package infinite;

import com.viaversion.viaaprilfools.protocol.s20w14infinitetov1_16.Protocol20w14infiniteTo1_16;
import com.viaversion.viaaprilfools.protocol.s20w14infinitetov1_16.packet.ClientboundPackets20w14infinite;
import com.viaversion.viaaprilfools.protocol.s20w14infinitetov1_16.packet.ServerboundPackets20w14infinite;
import com.viaversion.viaversion.api.Via;
import com.viaversion.viaversion.api.data.Mappings;
import com.viaversion.viaversion.api.protocol.packet.PacketWrapper;
import com.viaversion.viaversion.api.type.Types;
import com.viaversion.viaversion.protocols.v1_15_2to1_16.packet.ServerboundPackets1_16;
import net.lenni0451.lambdaevents.EventHandler;
import net.raphimc.viaproxy.ViaProxy;
import net.raphimc.viaproxy.plugins.ViaProxyPlugin;
import net.raphimc.viaproxy.plugins.events.ProxyStartEvent;

import java.io.File;
import java.nio.file.Files;
import java.util.List;

/**
 * ViaProxy replaces each special block of 20w14infinite with an ordinary
 * block, for example book_box with bookshelf. Then the client can not tell
 * the two apart. This plugin changes the replacements to the blocks in the
 * file blockstates.txt. Each line of the file has the state number in
 * 20w14infinite and the state number in release 1.16.
 *
 * The plugin also answers the keep-alive packets of the server. The server
 * sends one each 15 seconds and ends the connection if the last one has no
 * answer. The browser client can not answer while it builds a large
 * dimension, because this work stops its only thread for a long time.
 */
public class InfinitePlugin extends ViaProxyPlugin {

    @Override
    public void onEnable() {
        ViaProxy.EVENT_MANAGER.register(this);
    }

    @EventHandler
    private void onProxyStart(final ProxyStartEvent event) throws Exception {
        answerKeepAlive();
        final File table = new File(this.getDataFolder(), "blockstates.txt");
        if (!table.isFile()) {
            System.out.println("[Infinite] The file " + table + " does not exist. No block changes.");
            return;
        }
        final Mappings mappings = Protocol20w14infiniteTo1_16.MAPPINGS.getBlockStateMappings();
        final List<String> lines = Files.readAllLines(table.toPath());
        int count = 0;
        for (final String line : lines) {
            final String[] parts = line.trim().split("\\s+");
            if (parts.length != 2) continue;
            mappings.setNewId(Integer.parseInt(parts[0]), Integer.parseInt(parts[1]));
            count++;
        }
        System.out.println("[Infinite] Changed the replacements of " + count + " block states.");
    }

    private void answerKeepAlive() {
        final Protocol20w14infiniteTo1_16 protocol =
                Via.getManager().getProtocolManager().getProtocol(Protocol20w14infiniteTo1_16.class);
        // Answer the server immediately. The client also gets the packet,
        // because it ends the connection if it gets none for 30 seconds.
        protocol.appendClientbound(ClientboundPackets20w14infinite.KEEP_ALIVE, wrapper -> {
            final long id = wrapper.passthrough(Types.LONG);
            final PacketWrapper answer = PacketWrapper.create(ServerboundPackets20w14infinite.KEEP_ALIVE, wrapper.user());
            answer.write(Types.LONG, id);
            answer.sendToServer(Protocol20w14infiniteTo1_16.class);
        });
        // The server ends the connection if it gets a second answer. Thus
        // the answer of the client stops here.
        protocol.appendServerbound(ServerboundPackets1_16.KEEP_ALIVE, PacketWrapper::cancel);
        System.out.println("[Infinite] The proxy answers the keep-alive packets of the server.");
    }

}
