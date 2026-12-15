defmodule InfiniteProxy do
  @moduledoc """
  A WebSocket proxy in front of the official 20w14infinite server.

  The browser client sends the bytes of the game protocol (protocol 709) in
  WebSocket binary messages. The proxy sends them to the game server over
  TCP, and sends the bytes of the server back in binary messages.

  The proxy also answers the keep-alive packets of the server. The server
  sends one each 15 seconds and ends the connection when an answer does not
  come in 30 seconds. A browser on a phone can be busy for longer while it
  builds a large dimension. The proxy answers immediately, and it removes
  the late answers of the browser, because the server ends the connection
  when it gets an answer that it did not ask for.

  The proxy does not change the stream of the server. It reads a copy of it.

  Usage: beam.com proxy/infinite_proxy.ex -- [--listen HOST:PORT] [--target HOST:PORT] [--debug] [--client-buffer BYTES]
  The defaults are 127.0.0.1:25567 and 127.0.0.1:25565. With --debug, the
  proxy writes the number and the size of each packet of a player. With
  --client-buffer, the send buffer to each player is small; this is for a
  test of a player that reads slowly (proxy/proxy-test.js --block).
  """

  def main(args) do
    options = parse_args(args, %{listen: {{127, 0, 0, 1}, 25567}, target: {~c"127.0.0.1", 25565}})
    {ip, port} = options.listen

    {:ok, listener} =
      :gen_tcp.listen(port, [:binary, packet: :raw, active: false, reuseaddr: true, ip: ip, backlog: 64])

    log("listening on #{:inet.ntoa(ip)}:#{port}, target #{elem(options.target, 0)}:#{elem(options.target, 1)}")
    accept(listener, options.target)
  end

  defp parse_args(["--listen", value | rest], options) do
    {host, port} = split_address(value)
    {:ok, ip} = :inet.parse_address(String.to_charlist(host))
    parse_args(rest, %{options | listen: {ip, port}})
  end

  defp parse_args(["--target", value | rest], options) do
    {host, port} = split_address(value)
    parse_args(rest, %{options | target: {String.to_charlist(host), port}})
  end

  defp parse_args(["--debug" | rest], options) do
    :persistent_term.put(:infinite_debug, true)
    parse_args(rest, options)
  end

  defp parse_args(["--client-buffer", bytes | rest], options) do
    :persistent_term.put(:infinite_client_buffer, String.to_integer(bytes))
    parse_args(rest, options)
  end

  defp parse_args([], options), do: options

  defp parse_args([other | _], _options) do
    raise ArgumentError, "unknown argument: #{other}"
  end

  defp split_address(value) do
    [host, port] = String.split(value, ":", parts: 2)
    {host, String.to_integer(port)}
  end

  defp accept(listener, target) do
    {:ok, socket} = :gen_tcp.accept(listener)
    pid = spawn(fn -> InfiniteProxy.Connection.start(socket, target) end)
    :ok = :gen_tcp.controlling_process(socket, pid)
    send(pid, :socket_ready)
    accept(listener, target)
  end

  @doc false
  def log(text) do
    time = :calendar.system_time_to_rfc3339(:os.system_time(:second), offset: ~c"Z")
    IO.puts(:stderr, "#{time} proxy: #{text}")
  end
end

defmodule InfiniteProxy.Protocol do
  @moduledoc """
  The frames of the game protocol, and the state of one connection.

  A frame is a VarInt length and the packet. After the server sends "set
  compression", the packet is a VarInt data length (0 for a packet that
  is not compressed) and the data, which is zlib data when it is
  compressed. The data is a VarInt packet number and the fields.

  The connection is not encrypted, because the server runs in offline mode.
  If the server asks for encryption, the proxy only copies the bytes.
  """

  import Bitwise

  # Protocol 709 (20w14infinite, also 20w13b in minecraft-data).
  @login_encryption 0x01
  @login_success 0x02
  @login_compression 0x03
  @play_keep_alive_to_client 0x21
  @play_keep_alive_to_server 0x0F
  # A keep-alive packet has 9 bytes of data. Only small packets are unpacked.
  @inspect_limit 64
  @max_frame 8 * 1024 * 1024

  defstruct phase: :handshake, threshold: -1, from_client: <<>>, from_server: <<>>, answered: 0, dropped: 0,
            login_started: false

  def new, do: %__MODULE__{}

  @doc """
  Bytes from the client. Returns the new state and the bytes for the server.
  """
  def from_client(%__MODULE__{phase: :opaque} = state, bytes), do: {state, bytes}

  def from_client(state, bytes) do
    {frames, rest} = split_frames(state.from_client <> bytes)
    state = %{state | from_client: rest}

    Enum.reduce(frames, {state, []}, fn frame, {state, out} ->
      case client_packet(state, frame) do
        {:drop, state} -> {%{state | dropped: state.dropped + 1}, out}
        {:keep, state} -> {state, [out | frame]}
      end
    end)
  end

  @doc """
  Bytes from the server. Returns the new state and the bytes for the server
  (the answers to keep-alive packets, or ""). The bytes of the server go to
  the client unchanged.
  """
  def from_server(%__MODULE__{phase: :opaque} = state, _bytes), do: {state, ""}

  def from_server(state, bytes) do
    {frames, rest} = split_frames(state.from_server <> bytes)
    state = %{state | from_server: rest}

    {state, answers} =
      Enum.reduce(frames, {state, []}, fn frame, {state, answers} ->
        {state, answer} = server_packet(state, frame)
        {state, [answers | answer]}
      end)

    {state, IO.iodata_to_binary(answers)}
  end

  defp client_packet(%{phase: :handshake} = state, frame) do
    # The handshake: protocol version, address, port, next state.
    with {:ok, 0x00, fields} <- packet(state, frame),
         {:ok, _version, fields} <- read_varint(fields),
         {:ok, length, fields} <- read_varint(fields),
         <<_address::binary-size(^length), _port::16, fields::binary>> <- fields,
         {:ok, next, _} <- read_varint(fields) do
      if :persistent_term.get(:infinite_debug, false), do: InfiniteProxy.log("handshake: next state #{next}")
      {:keep, %{state | phase: if(next == 2, do: :login, else: :status)}}
    else
      _ -> {:keep, %{state | phase: :opaque}}
    end
  end

  # The browser client 3.0.0 sent its handshake and its login start two times
  # on a WebSocket (client/patches/websocket-connect.patch corrects it); the
  # second handshake became an empty packet 0x00 in the login state, and
  # the server ended the connection. A client sends only one login start,
  # thus the proxy keeps the first and removes the other packets 0x00 of the
  # login state.
  defp client_packet(%{phase: :login} = state, frame) do
    debug(state, frame)

    case packet(state, frame) do
      {:ok, 0x00, _} when state.login_started -> {:drop, state}
      {:ok, 0x00, _} -> {:keep, %{state | login_started: true}}
      _ -> {:keep, state}
    end
  end

  defp client_packet(%{phase: :play} = state, frame) do
    debug(state, frame)

    case packet(state, frame) do
      {:ok, @play_keep_alive_to_server, _} -> {:drop, state}
      _ -> {:keep, state}
    end
  end

  defp client_packet(state, frame) do
    debug(state, frame)
    {:keep, state}
  end

  defp debug(state, frame) do
    if :persistent_term.get(:infinite_debug, false) do
      case packet(state, frame) do
        {:ok, id, fields} ->
          InfiniteProxy.log("player packet #{state.phase} 0x#{Integer.to_string(id, 16)}, #{byte_size(fields)} bytes: " <>
            Base.encode16(binary_part(fields, 0, min(byte_size(fields), 24))))

        other ->
          InfiniteProxy.log("player packet #{state.phase}: #{inspect(other)}, frame #{byte_size(frame)} bytes")
      end
    end
  end

  defp server_packet(%{phase: :login} = state, frame) do
    case packet(state, frame) do
      {:ok, @login_compression, fields} ->
        {:ok, threshold, _} = read_varint(fields)
        {%{state | threshold: threshold}, []}

      {:ok, @login_success, _} ->
        {%{state | phase: :play}, []}

      {:ok, @login_encryption, _} ->
        InfiniteProxy.log("the server asks for encryption; the proxy only copies the bytes now")
        {%{state | phase: :opaque}, []}

      _ ->
        {state, []}
    end
  end

  defp server_packet(%{phase: :play} = state, frame) do
    case packet(state, frame) do
      {:ok, @play_keep_alive_to_client, <<id::binary-size(8)>>} ->
        answer = encode_packet(state, <<@play_keep_alive_to_server>> <> id)
        {%{state | answered: state.answered + 1}, answer}

      _ ->
        {state, []}
    end
  end

  defp server_packet(state, _frame), do: {state, []}

  @doc """
  Splits bytes into complete frames (with their length field) and the rest.
  """
  def split_frames(bytes), do: split_frames(bytes, [])

  defp split_frames(bytes, frames) do
    case read_varint(bytes) do
      {:ok, length, body} when length > @max_frame ->
        raise "a frame of #{length} bytes is too large (#{byte_size(body)})"

      {:ok, length, body} when byte_size(body) >= length ->
        total = byte_size(bytes) - byte_size(body) + length
        <<frame::binary-size(^total), rest::binary>> = bytes
        split_frames(rest, [frame | frames])

      _ ->
        {Enum.reverse(frames), bytes}
    end
  end

  @doc """
  The packet number and the fields of a complete frame, if the packet is
  small enough to read.
  """
  def packet(state, frame) do
    {:ok, _length, body} = read_varint(frame)

    data =
      if state.threshold < 0 do
        {:ok, body}
      else
        case read_varint(body) do
          {:ok, 0, data} -> {:ok, data}
          {:ok, size, compressed} when size <= @inspect_limit -> {:ok, :zlib.uncompress(compressed)}
          _ -> :large
        end
      end

    with {:ok, data} <- data, {:ok, id, fields} <- read_varint(data) do
      {:ok, id, fields}
    else
      _ -> :skip
    end
  end

  @doc """
  A frame with this data (a packet number and fields), in the format of
  the state: with or without the compression header.
  """
  def encode_packet(state, data) do
    body =
      cond do
        state.threshold < 0 -> data
        byte_size(data) < state.threshold -> [encode_varint(0), data]
        true -> [encode_varint(byte_size(data)), :zlib.compress(data)]
      end

    [encode_varint(IO.iodata_length(body)), body]
  end

  def read_varint(bytes), do: read_varint(bytes, 0, 0)

  defp read_varint(<<1::1, value::7, rest::binary>>, shift, acc) when shift < 28,
    do: read_varint(rest, shift + 7, acc ||| value <<< shift)

  defp read_varint(<<0::1, value::7, rest::binary>>, shift, acc) do
    <<number::signed-32>> = <<(acc ||| value <<< shift)::32>>
    {:ok, number, rest}
  end

  defp read_varint(<<_::1, _::7, _::binary>>, _shift, _acc), do: :error
  defp read_varint(<<>>, _shift, _acc), do: :more

  def encode_varint(value) when value < 0, do: encode_varint(value + 0x1_0000_0000)
  def encode_varint(value) when value < 0x80, do: <<value>>
  def encode_varint(value), do: <<1::1, value &&& 0x7F::7>> <> encode_varint(value >>> 7)
end

defmodule InfiniteProxy.WebSocket do
  @moduledoc """
  The parts of RFC 6455 that the proxy needs: the handshake of the server,
  and binary, close, ping, and pong frames.
  """

  import Bitwise
  @guid "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
  @max_payload 16 * 1024 * 1024

  @doc """
  Reads an HTTP request head. Returns {:ok, response, rest} for a valid
  WebSocket request, or {:error, response}.
  """
  def handshake(head) do
    [request_line | header_lines] = String.split(head, "\r\n")

    headers =
      for line <- header_lines, [name, value] <- [String.split(line, ":", parts: 2)], into: %{} do
        {String.downcase(String.trim(name)), String.trim(value)}
      end

    upgrade = String.downcase(Map.get(headers, "upgrade", ""))
    key = Map.get(headers, "sec-websocket-key", "")

    if String.starts_with?(request_line, "GET ") and upgrade == "websocket" and key != "" do
      accept = Base.encode64(:crypto.hash(:sha, key <> @guid))

      {:ok,
       "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" <>
         "Sec-WebSocket-Accept: #{accept}\r\n\r\n"}
    else
      {:error, "HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"}
    end
  end

  @doc "A frame from the server to the client (not masked)."
  def encode(opcode, payload) do
    size = IO.iodata_length(payload)

    length =
      cond do
        size < 126 -> <<size>>
        size < 65_536 -> <<126, size::16>>
        true -> <<127, size::64>>
      end

    [<<1::1, 0::3, opcode::4>>, length, payload]
  end

  @doc """
  Reads the complete frames of a client. Returns {frames, rest}, where a
  frame is {opcode, final?, payload}. A frame of a client must be masked.
  """
  def decode(bytes), do: decode(bytes, [])

  defp decode(<<final::1, _rsv::3, opcode::4, 1::1, length::7, rest::binary>> = bytes, frames) do
    {size, rest} =
      case {length, rest} do
        {126, <<size::16, rest::binary>>} -> {size, rest}
        {127, <<size::64, rest::binary>>} -> {size, rest}
        {length, rest} when length < 126 -> {length, rest}
        {_, rest} -> {:more, rest}
      end

    cond do
      size == :more ->
        {Enum.reverse(frames), bytes}

      size > @max_payload ->
        raise "a WebSocket frame of #{size} bytes is too large"

      true ->
        case rest do
          <<mask::binary-size(4), payload::binary-size(^size), rest::binary>> ->
            decode(rest, [{opcode, final == 1, unmask(payload, mask)} | frames])

          _ ->
            {Enum.reverse(frames), bytes}
        end
    end
  end

  defp decode(<<_::8, 0::1, _::7, _::binary>>, _frames), do: raise("a client frame is not masked")
  defp decode(bytes, frames), do: {Enum.reverse(frames), bytes}

  defp unmask(payload, <<m::32>>) do
    size = byte_size(payload)
    whole = div(size, 4) * 4
    <<body::binary-size(^whole), tail::binary>> = payload
    head = for <<word::32 <- body>>, into: <<>>, do: <<bxor(word, m)::32>>
    <<m1, m2, m3, _>> = <<m::32>>
    keys = [m1, m2, m3]

    tail =
      tail
      |> :binary.bin_to_list()
      |> Enum.zip(keys)
      |> Enum.map(fn {byte, key} -> bxor(byte, key) end)
      |> :binary.list_to_bin()

    head <> tail
  end
end

defmodule InfiniteProxy.Connection do
  @moduledoc """
  One process for each player: the WebSocket of the browser and the TCP
  connection to the game server.

  A second process writes to the browser. A browser that builds a large
  dimension reads slowly, and a write to it can wait for a long time. The
  first process must not wait: it reads the server and answers each
  keep-alive packet at once. If more than @max_queued bytes wait for the
  browser, the connection ends.
  """

  alias InfiniteProxy.{Protocol, WebSocket}
  @head_timeout 10_000
  @max_queued 64 * 1024 * 1024

  def start(socket, target) do
    receive do
      :socket_ready -> :ok
    after
      5_000 -> exit(:normal)
    end

    with {:ok, head, rest} <- read_head(socket, <<>>),
         {:ok, response} <- WebSocket.handshake(head),
         {:ok, server} <- connect(target) do
      :ok = :gen_tcp.send(socket, response)

      case :persistent_term.get(:infinite_client_buffer, nil) do
        nil -> :ok
        bytes -> :inet.setopts(socket, sndbuf: bytes, buffer: bytes, high_watermark: bytes, low_watermark: div(bytes, 2))
      end

      :ok = :inet.setopts(socket, active: :once)
      :ok = :inet.setopts(server, active: :once)
      InfiniteProxy.log("a player connected")
      # The bytes that wait for the browser: the reader adds, the writer subtracts.
      queued = :counters.new(1, [:atomics])
      writer = spawn_link(fn -> write_loop(socket, queued) end)
      state = %{client: socket, server: server, writer: writer, queued: queued, ws: rest, message: [], game: Protocol.new()}
      state = client_bytes(state, <<>>)
      loop(state)
    else
      {:error, response} when is_binary(response) ->
        :gen_tcp.send(socket, response)
        :gen_tcp.close(socket)

      {:error, reason} ->
        InfiniteProxy.log("no connection: #{inspect(reason)}")
        :gen_tcp.send(socket, "HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
        :gen_tcp.close(socket)
    end
  end

  defp read_head(socket, buffer) do
    case :binary.split(buffer, "\r\n\r\n") do
      [head, rest] ->
        {:ok, head, rest}

      [_] when byte_size(buffer) > 16_384 ->
        {:error, "HTTP/1.1 431 Request Header Fields Too Large\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"}

      [_] ->
        case :gen_tcp.recv(socket, 0, @head_timeout) do
          {:ok, data} -> read_head(socket, buffer <> data)
          {:error, reason} -> {:error, reason}
        end
    end
  end

  defp connect({host, port}) do
    :gen_tcp.connect(host, port, [:binary, packet: :raw, active: false, nodelay: true], 5_000)
  end

  defp loop(state) do
    receive do
      {:tcp, socket, data} when socket == state.client ->
        state = client_bytes(state, data)
        :inet.setopts(state.client, active: :once)
        loop(state)

      {:tcp, socket, data} when socket == state.server ->
        {game, answers} = Protocol.from_server(state.game, data)
        send_server(state, answers)
        send_client(state, WebSocket.encode(2, data))
        :inet.setopts(state.server, active: :once)

        if :counters.get(state.queued, 1) > @max_queued do
          finish(%{state | game: game}, "the player reads too slowly")
        else
          loop(%{state | game: game})
        end

      {:tcp_closed, socket} ->
        finish(state, if(socket == state.client, do: "the player closed the connection", else: "the server closed the connection"))

      {:tcp_error, _socket, reason} ->
        finish(state, "error #{inspect(reason)}")

      {:close, reason} ->
        finish(state, reason)
    end
  end

  # The WebSocket frames of the browser carry the bytes of the game.
  defp client_bytes(state, data) do
    {frames, rest} = WebSocket.decode(state.ws <> data)
    state = %{state | ws: rest}

    Enum.reduce(frames, state, fn
      {opcode, final, payload}, state when opcode in [0, 1, 2] ->
        message = [state.message | payload]

        if final do
          {game, bytes} = Protocol.from_client(state.game, IO.iodata_to_binary(message))
          send_server(state, bytes)
          %{state | game: game, message: []}
        else
          %{state | message: message}
        end

      {8, _final, _payload}, state ->
        send_client(state, WebSocket.encode(8, <<1000::16>>))
        send(self(), {:close, "the player closed the WebSocket"})
        state

      {9, _final, payload}, state ->
        send_client(state, WebSocket.encode(10, payload))
        state

      _frame, state ->
        state
    end)
  end

  defp send_client(state, bytes) do
    :counters.add(state.queued, 1, IO.iodata_length(bytes))
    send(state.writer, {:send, bytes})
  end

  defp write_loop(socket, queued) do
    receive do
      {:send, bytes} ->
        result = :gen_tcp.send(socket, bytes)
        :counters.sub(queued, 1, IO.iodata_length(bytes))

        case result do
          :ok -> write_loop(socket, queued)
          {:error, _reason} -> :ok
        end
    end
  end

  defp send_server(state, bytes) do
    if IO.iodata_length(bytes) > 0, do: :gen_tcp.send(state.server, bytes), else: :ok
  end

  defp finish(state, reason) do
    InfiniteProxy.log(
      "a player disconnected (#{reason}); keep-alive answers: #{state.game.answered}, " <>
        "late answers of the player removed: #{state.game.dropped}"
    )

    # A linked process does not stop when this process ends normally.
    Process.exit(state.writer, :kill)
    :gen_tcp.close(state.client)
    :gen_tcp.close(state.server)
    exit(:normal)
  end
end
