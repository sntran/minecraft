# Tests for proxy/infinite_proxy.ex.
# Usage: elixir -r proxy/infinite_proxy.ex proxy/infinite_proxy_test.exs
# (with BEAM.com: a link "elixir.com" to beam.com is the elixir tool).
ExUnit.start()

defmodule InfiniteProxy.ProtocolTest do
  use ExUnit.Case, async: true
  alias InfiniteProxy.Protocol

  defp frame(data), do: IO.iodata_to_binary([Protocol.encode_varint(byte_size(data)), data])
  # A frame after "set compression", not compressed.
  defp small(data), do: frame(Protocol.encode_varint(0) <> data)
  defp handshake(next), do: frame(<<0x00>> <> Protocol.encode_varint(709) <> <<9, "127.0.0.1", 25565::16>> <> Protocol.encode_varint(next))

  # A connection after the login: compression from 256 bytes.
  defp in_play do
    state = Protocol.new()
    {state, _} = Protocol.from_client(state, handshake(2))
    {state, ""} = Protocol.from_server(state, IO.iodata_to_binary([frame(<<0x03>> <> Protocol.encode_varint(256))]))
    {state, _} = Protocol.from_server(state, small(<<0x02, 0::128, 3, "kid">>))
    state
  end

  test "VarInt numbers" do
    for n <- [0, 1, 127, 128, 255, 25565, 2_097_151, 2_147_483_647, -1, -2_147_483_648] do
      bytes = Protocol.encode_varint(n)
      assert {:ok, ^n, <<9>>} = Protocol.read_varint(bytes <> <<9>>)
    end

    assert Protocol.encode_varint(300) == <<0xAC, 0x02>>
    assert Protocol.read_varint(<<0x80>>) == :more
    assert Protocol.read_varint(<<0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x01>>) == :error
  end

  test "frames in parts" do
    bytes = frame("abc") <> frame(String.duplicate("x", 300)) <> binary_part(frame("defg"), 0, 2)
    {frames, rest} = Protocol.split_frames(bytes)
    assert frames == [frame("abc"), frame(String.duplicate("x", 300))]
    assert rest == binary_part(frame("defg"), 0, 2)
  end

  test "the handshake selects the login" do
    {state, out} = Protocol.from_client(Protocol.new(), handshake(2))
    assert state.phase == :login
    assert IO.iodata_to_binary(out) == handshake(2)
    {state, _} = Protocol.from_client(Protocol.new(), handshake(1))
    assert state.phase == :status
  end

  test "set compression and login success" do
    state = in_play()
    assert state.phase == :play
    assert state.threshold == 256
  end

  test "a keep-alive of the server gets an answer, and the server bytes stay unchanged" do
    state = in_play()
    keep_alive = small(<<0x21, 1234567890123::64>>)
    {state, answer} = Protocol.from_server(state, keep_alive <> small(<<0x30, "other">>))
    assert answer == small(<<0x0F, 1234567890123::64>>)
    assert state.answered == 1
  end

  test "a keep-alive in two parts gets one answer" do
    state = in_play()
    bytes = small(<<0x21, 7::64>>)
    {state, ""} = Protocol.from_server(state, binary_part(bytes, 0, 4))
    {state, answer} = Protocol.from_server(state, binary_part(bytes, 4, byte_size(bytes) - 4))
    assert answer == small(<<0x0F, 7::64>>)
    assert state.answered == 1
  end

  test "the late answer of the player is removed, other packets stay" do
    state = in_play()
    chat = small(<<0x03, 5, "hello">>)
    {state, out} = Protocol.from_client(state, small(<<0x0F, 7::64>>) <> chat)
    assert IO.iodata_to_binary(out) == chat
    assert state.dropped == 1
  end

  test "a packet of the player in parts goes to the server when it is complete" do
    state = in_play()
    chat = small(<<0x03, 5, "hello">>)
    {state, out} = Protocol.from_client(state, binary_part(chat, 0, 3))
    assert IO.iodata_to_binary(out) == ""
    {_state, out} = Protocol.from_client(state, binary_part(chat, 3, byte_size(chat) - 3))
    assert IO.iodata_to_binary(out) == chat
  end

  test "a small packet that is compressed is read" do
    state = in_play()
    data = <<0x21, 99::64>>
    compressed = frame(Protocol.encode_varint(byte_size(data)) <> :zlib.compress(data))
    {_state, answer} = Protocol.from_server(state, compressed)
    assert answer == small(<<0x0F, 99::64>>)
  end

  test "a large compressed packet is not unpacked" do
    state = in_play()
    data = <<0x22>> <> :crypto.strong_rand_bytes(5000)
    big = frame(Protocol.encode_varint(byte_size(data)) <> :zlib.compress(data))
    {state, answer} = Protocol.from_server(state, big)
    assert answer == ""
    assert state.answered == 0
  end

  test "with a threshold of 0, the answer is compressed" do
    state = %{in_play() | threshold: 0}
    answer = IO.iodata_to_binary(Protocol.encode_packet(state, <<0x0F, 5::64>>))
    {:ok, _length, body} = Protocol.read_varint(answer)
    {:ok, 9, compressed} = Protocol.read_varint(body)
    assert :zlib.uncompress(compressed) == <<0x0F, 5::64>>
  end

  test "without compression, the answer has no data length" do
    state = %{in_play() | threshold: -1}
    keep_alive = frame(<<0x21, 3::64>>)
    {_state, answer} = Protocol.from_server(state, keep_alive)
    assert answer == frame(<<0x0F, 3::64>>)
  end

  test "a second login start and an empty packet 0x00 in the login state are removed" do
    {state, _} = Protocol.from_client(Protocol.new(), handshake(2))
    login = frame(<<0x00, 3, "kid">>)
    {state, out} = Protocol.from_client(state, login <> frame(<<0x00>>) <> login)
    assert IO.iodata_to_binary(out) == login
    assert state.dropped == 2
  end

  test "a request for encryption makes the connection opaque" do
    state = Protocol.new()
    {state, _} = Protocol.from_client(state, handshake(2))
    {state, ""} = Protocol.from_server(state, frame(<<0x01, 0>>))
    assert state.phase == :opaque
    {_state, out} = Protocol.from_client(state, "any bytes")
    assert out == "any bytes"
  end

  test "a frame that is too large stops the connection" do
    assert_raise RuntimeError, fn -> Protocol.split_frames(Protocol.encode_varint(9_000_000)) end
  end
end

defmodule InfiniteProxy.WebSocketTest do
  use ExUnit.Case, async: true
  alias InfiniteProxy.WebSocket

  defp client_frame(opcode, payload, final \\ true) do
    mask = <<1, 2, 3, 4>>
    <<m::32>> = mask
    masked = for <<b <- payload>>, into: <<>>, do: <<b>>
    size = byte_size(payload)

    length =
      cond do
        size < 126 -> <<1::1, size::7>>
        size < 65_536 -> <<1::1, 126::7, size::16>>
        true -> <<1::1, 127::7, size::64>>
      end

    _ = m
    keys = Stream.cycle(:binary.bin_to_list(mask))
    body = Enum.zip(:binary.bin_to_list(masked), keys) |> Enum.map(fn {b, k} -> Bitwise.bxor(b, k) end)
    <<if(final, do: 1, else: 0)::1, 0::3, opcode::4>> <> length <> mask <> :binary.list_to_bin(body)
  end

  test "the handshake of RFC 6455" do
    head = "GET /mc?client_mcraft= HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13"
    {:ok, response} = WebSocket.handshake(head)
    assert response =~ "101 Switching Protocols"
    assert response =~ "Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n"
  end

  test "a request that is not a WebSocket" do
    assert {:error, "HTTP/1.1 400" <> _} = WebSocket.handshake("GET / HTTP/1.1\r\nHost: x")
  end

  test "masked frames of the client, small, medium, and large" do
    for size <- [0, 5, 125, 126, 1000, 70_000] do
      payload = :crypto.strong_rand_bytes(size)
      assert {[{2, true, ^payload}], ""} = WebSocket.decode(client_frame(2, payload))
    end
  end

  test "frames in parts" do
    bytes = client_frame(2, "abc") <> client_frame(2, "defgh", false)
    cut = byte_size(bytes) - 2
    {frames, rest} = WebSocket.decode(binary_part(bytes, 0, cut))
    assert frames == [{2, true, "abc"}]
    {frames, ""} = WebSocket.decode(rest <> binary_part(bytes, cut, 2))
    assert frames == [{2, false, "defgh"}]
  end

  test "a frame that is not masked is refused" do
    assert_raise RuntimeError, fn -> WebSocket.decode(<<0x82, 3, "abc">>) end
  end

  test "frames of the server" do
    assert IO.iodata_to_binary(WebSocket.encode(2, "abc")) == <<0x82, 3, "abc">>
    assert <<0x82, 126, 300::16, _::binary-size(300)>> = IO.iodata_to_binary(WebSocket.encode(2, String.duplicate("x", 300)))
    assert <<0x82, 127, 70_000::64, _::binary>> = IO.iodata_to_binary(WebSocket.encode(2, String.duplicate("x", 70_000)))
  end
end

defmodule InfiniteProxy.SlowPlayerTest do
  # A player that does not read must not stop the answers to the keep-alive
  # packets: the game server ends a connection after 30 seconds without an
  # answer. The fake player has a receive buffer of 1 KB and reads nothing
  # after the login; the fake server sends 12 MB and then a keep-alive.
  use ExUnit.Case
  alias InfiniteProxy.Protocol

  defp frame(data), do: IO.iodata_to_binary([Protocol.encode_varint(byte_size(data)), data])

  defp ws_frame(payload) do
    mask = <<1, 2, 3, 4>>
    masked = for {byte, i} <- Enum.with_index(:binary.bin_to_list(payload)), into: <<>>, do: <<Bitwise.bxor(byte, :binary.at(mask, rem(i, 4)))>>
    size = byte_size(payload)
    length = if size < 126, do: <<1::1, size::7>>, else: <<1::1, 126::7, size::16>>
    <<0x82>> <> length <> mask <> masked
  end

  defp read_frames(socket, buffer, wanted) do
    {frames, rest} = Protocol.split_frames(buffer)

    if Enum.any?(frames, &(&1 == wanted)) do
      :ok
    else
      case :gen_tcp.recv(socket, 0, 5_000) do
        {:ok, data} -> read_frames(socket, rest <> data, wanted)
        {:error, reason} -> {:error, reason}
      end
    end
  end

  test "a player that reads nothing does not stop the keep-alive answers" do
    {:ok, game} = :gen_tcp.listen(0, [:binary, active: false, reuseaddr: true, ip: {127, 0, 0, 1}])
    {:ok, game_port} = :inet.port(game)
    {:ok, probe} = :gen_tcp.listen(0, [:binary, active: false, ip: {127, 0, 0, 1}])
    {:ok, proxy_port} = :inet.port(probe)
    :gen_tcp.close(probe)
    :persistent_term.put(:infinite_client_buffer, 4096)
    spawn(fn -> InfiniteProxy.main(["--listen", "127.0.0.1:#{proxy_port}", "--target", "127.0.0.1:#{game_port}"]) end)
    Process.sleep(200)

    {:ok, player} = :gen_tcp.connect(~c"127.0.0.1", proxy_port, [:binary, active: false, recbuf: 1024, buffer: 1024])
    :ok = :gen_tcp.send(player, "GET /mc HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n")
    {:ok, "HTTP/1.1 101" <> _} = :gen_tcp.recv(player, 0, 5_000)
    handshake = frame(<<0x00>> <> Protocol.encode_varint(709) <> <<9, "127.0.0.1", 25565::16>> <> Protocol.encode_varint(2))
    :ok = :gen_tcp.send(player, ws_frame(handshake <> frame(<<0x00, 3, "kid">>)))

    {:ok, server} = :gen_tcp.accept(game, 5_000)
    {:ok, _login} = :gen_tcp.recv(server, 0, 5_000)
    # The login without compression, then 12 MB of game data, then a keep-alive.
    :ok = :gen_tcp.send(server, frame(<<0x02, 0::128, 3, "kid">>))
    junk = frame(<<0x22>> <> :binary.copy(<<7>>, 65_536))
    sender = spawn(fn ->
      for _ <- 1..190, do: :gen_tcp.send(server, junk)
      :gen_tcp.send(server, frame(<<0x21, 42::64>>))
    end)

    assert read_frames(server, <<>>, frame(<<0x0F, 42::64>>)) == :ok
    Process.exit(sender, :kill)
    processes = length(Process.list())
    :gen_tcp.close(player)
    :gen_tcp.close(server)
    Process.sleep(300)
    # The connection and its writer end.
    assert length(Process.list()) <= processes - 2
  end
end
