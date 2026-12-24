package infinite;

import java.io.BufferedReader;
import java.awt.image.BufferedImage;
import java.io.FileReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import javax.imageio.ImageIO;
import java.io.PrintStream;
import java.lang.reflect.Array;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Print the values of a dimension of 20w14infinite as JSON.
 *
 * The program uses the classes in the client file of the game. It does
 * not start the game. It finds each class, field, and method by its name
 * in the mappings of Mojang. The server file has the same fields, but it
 * does not have the functions for the fog, the sky, and the light map.
 *
 * Usage: java -cp client.jar:libraries:classes infinite.DimDump MAPPINGS DIRECTORY DIMENSION...
 * A DIMENSION is a text as in the command /warp, or the number of the
 * dimension in the network protocol. The client gets this number.
 * The text "special" is for all the dimensions that have their own class.
 * The text "-" reads the dimensions from the standard input, one in each
 * line, until its end. Thus one program makes the files for many
 * dimensions, and only the first one needs the time to start.
 * The result for each dimension is the file DIRECTORY/dim-NUMBER.json.
 */
public class DimDump {

    static final Map<String, String> OBF = new HashMap<>();
    static final Map<String, String> PLAIN = new HashMap<>();
    static final Map<String, Map<String, String>> FIELDS = new HashMap<>();
    static final Map<String, List<String[]>> METHODS = new HashMap<>();
    static final String PKG = "net.minecraft.world.level.";
    static final int FORMAT = 2;

    public static void main(final String[] args) throws Exception {
        readMappings(args[0]);
        // The classes of the game take System.out. Keep it for the report.
        final PrintStream report = System.out;
        call(null, type("net.minecraft.server.Bootstrap"), "bootStrap");
        loadColormaps();
        // The text "special" is for all the dimensions that have their own class in the game.
        final List<String> names = new ArrayList<>();
        for (int i = 2; i < args.length; i++) {
            if (!args[i].equals("special")) {
                names.add(args[i]);
                continue;
            }
            final Object customs = field(type(PKG + "dimension.DimensionGenerator"), "CUSTOMS").get(null);
            for (final Object key : ((Map<?, ?>) customs).keySet()) names.add(String.valueOf((Integer) key - 1));
        }
        int failures = 0;
        for (final String name : names) {
            if (name.equals("-")) {
                report.println("ready");
                report.flush();
                final BufferedReader input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
                String line;
                while ((line = input.readLine()) != null) if (!line.isEmpty()) write(line, args[1], report);
            } else if (!write(name, args[1], report)) {
                failures++;
            }
        }
        report.flush();
        System.exit(failures == 0 ? 0 : 1);
    }

    // Make the file of one dimension. A reader never sees a part of a file.
    static boolean write(final String name, final String directory, final PrintStream report) {
        try {
            final Map<String, Object> result = dimension(name);
            final StringBuilder out = new StringBuilder();
            json(out, result);
            final Path file = Paths.get(directory, "dim-" + result.get("number") + ".json");
            final Path part = Paths.get(directory, "dim-" + result.get("number") + ".part");
            Files.write(part, out.append('\n').toString().getBytes(StandardCharsets.UTF_8));
            Files.move(part, file, StandardCopyOption.REPLACE_EXISTING);
            report.println(name + " -> " + file);
            return true;
        } catch (final Exception e) {
            // For example, the End can not be made without a level.
            final Throwable cause = e.getCause() == null ? e : e.getCause();
            report.println(name + " -> error: " + cause);
            return false;
        } finally {
            report.flush();
        }
    }

    // The game reads the colors of grass and leaves from two images. Without
    // them, a biome with no fixed color gives the color 0.
    static void loadColormaps() throws Exception {
        final String[][] maps = {{"GrassColor", "grass"}, {"FoliageColor", "foliage"}};
        for (final String[] map : maps) {
            final String resource = "/assets/minecraft/textures/colormap/" + map[1] + ".png";
            try (InputStream input = DimDump.class.getResourceAsStream(resource)) {
                if (input == null) throw new IllegalStateException("The class path has no " + resource);
                final BufferedImage image = ImageIO.read(input);
                final int[] pixels = image.getRGB(0, 0, image.getWidth(), image.getHeight(), null, 0, image.getWidth());
                call(null, type(PKG + map[0]), "init", (Object) pixels);
            }
        }
    }

    // The numbers of the generated biomes that each dimension added.
    static final Map<Integer, Set<Object>> ADDED = new HashMap<>();

    static Map<String, Object> dimension(final String text) throws Exception {
        final Map<String, Object> result = new LinkedHashMap<>();
        final Object registry = field(type("net.minecraft.core.Registry"), "BIOME").get(null);
        final Set<Object> before = new HashSet<>();
        for (final Object biome : (Iterable<?>) registry) before.add(attempt(registry, registry.getClass(), "getId", biome));
        final Class<?> typeClass = type(PKG + "dimension.DimensionType");
        final Class<?> dimClass = type(PKG + "dimension.Dimension");
        int number;
        try {
            number = Integer.parseInt(text);
        } catch (final NumberFormatException e) {
            // The hash of the text is the number in the server. The number in the network protocol is 1 less.
            number = (Integer) call(null, type(PKG + "dimension.DimHash"), "getHash", text) - 1;
            result.put("text", text);
        }
        result.put("number", number);
        result.put("numberInServer", number + 1);
        // Format 2: the colors of grass and leaves come from the colormaps.
        result.put("format", FORMAT);
        final Object dimType = call(null, typeClass, "getById", number);
        // The dimension keeps the level but does not use it for these values.
        final Object dim = call(dimType, typeClass, "create", new Object[] {null});
        result.put("class", PLAIN.get(dim.getClass().getName()));
        result.put("hasSkyLight", call(dim, dimClass, "isHasSkyLight"));
        result.put("fields", fields(dim, 2));

        final Map<String, Object> calls = new LinkedHashMap<>();
        for (final String name : new String[] {"isHasCeiling", "isUltraWarm", "hasGround", "getCloudHeight",
                "isNaturalDimension", "mayRespawn", "isEndSky", "getSunSize", "getSunTint",
                "getMoonSize", "getMoonTint"}) {
            calls.put(name, attempt(dim, dimClass, name));
        }
        calls.put("isFoggyAt", attempt(dim, dimClass, "isFoggyAt", 0, 0));
        // The angle of the sun for some times of the world, in ticks.
        final List<Object> times = new ArrayList<>();
        for (final long time : new long[] {0, 50, 100, 500, 1000, 3000, 6000, 9000, 12000, 15000, 18000, 21000, 24000, 30000}) {
            times.add(new Object[] {time, attempt(dim, dimClass, "getTimeOfDay", time, 0.0f)});
        }
        calls.put("getTimeOfDay", times);
        final Map<String, Object> shade = new LinkedHashMap<>();
        for (final Object direction : type("net.minecraft.core.Direction").getEnumConstants()) {
            shade.put(direction.toString(), new Object[] {attempt(dim, dimClass, "getBlockShade", direction, true),
                    attempt(dim, dimClass, "getBlockShade", direction, false)});
        }
        calls.put("getBlockShade", shade);
        // The fog color for the usual fog color of a biome and for white, at five levels of brightness.
        final Constructor<?> vec3 = type("net.minecraft.world.phys.Vec3").getConstructor(double.class, double.class, double.class);
        final List<Object> fog = new ArrayList<>();
        // The input is the fog color of the biome. Black and white give the
        // function for each color part, if it is affine.
        for (final double[] in : new double[][] {{0.7529412, 0.84705883, 1.0}, {1.0, 1.0, 1.0}, {0.0, 0.0, 0.0}}) {
            for (final float brightness : new float[] {0.0f, 0.25f, 0.5f, 0.75f, 1.0f}) {
                fog.add(new Object[] {in, brightness, attempt(dim, dimClass, "getBrightnessDependentFogColor",
                        vec3.newInstance(in[0], in[1], in[2]), brightness)});
            }
        }
        calls.put("getBrightnessDependentFogColor", fog);
        // The change to each color of the light map, for a gray color and for white.
        final Constructor<?> vector3f = type("com.mojang.math.Vector3f").getConstructor(float.class, float.class, float.class);
        final Map<String, Object> lightmap = new LinkedHashMap<>();
        for (final float in : new float[] {0.5f, 1.0f}) {
            final List<Object> cells = new ArrayList<>();
            for (int sky = 0; sky < 16; sky++) {
                for (int block = 0; block < 16; block++) {
                    final Object color = vector3f.newInstance(in, in, in);
                    attempt(dim, dimClass, "modifyLightmapColor", block, sky, color);
                    cells.add(color);
                }
            }
            lightmap.put(String.valueOf(in), cells);
        }
        calls.put("modifyLightmapColor", lightmap);
        result.put("calls", calls);

        // A new dimension adds its biomes to the table of biomes. A chunk has the number of a biome.
        final Class<?> biomeClass = type(PKG + "biome.Biome");
        // The table can also have the biomes of a dimension before this one.
        final Set<Object> added = ADDED.computeIfAbsent(number, key -> new HashSet<>());
        final List<Object> biomes = new ArrayList<>();
        for (final Object biome : (Iterable<?>) registry) {
            final Map<String, Object> b = new LinkedHashMap<>();
            final Object id = attempt(registry, registry.getClass(), "getId", biome);
            final String key = String.valueOf(attempt(registry, registry.getClass(), "getKey", biome));
            if (key.startsWith("_generated:")) {
                if (!before.contains(id)) added.add(id);
                if (!added.contains(id)) continue;
            }
            b.put("id", id);
            b.put("name", key);
            for (final String name : new String[] {"getTemperature", "getDownfall", "getSkyColor", "getFogColor",
                    "getFoliageColor", "getWaterColor", "getWaterFogColor", "getPrecipitation"}) {
                b.put(name, attempt(biome, biomeClass, name));
            }
            b.put("getGrassColor", attempt(biome, biomeClass, "getGrassColor", 0.0, 0.0));
            biomes.add(b);
        }
        result.put("biomes", biomes);
        return result;
    }

    // The mappings: "plain.Name -> obf:" for a class, then one line for each member.
    static void readMappings(final String file) throws Exception {
        try (BufferedReader reader = new BufferedReader(new FileReader(file))) {
            String line;
            String owner = null;
            while ((line = reader.readLine()) != null) {
                if (line.startsWith("#")) continue;
                final String[] sides = line.trim().split(" -> ");
                if (!line.startsWith(" ")) {
                    owner = sides[1].substring(0, sides[1].length() - 1);
                    OBF.put(sides[0], owner);
                    PLAIN.put(owner, sides[0]);
                    FIELDS.put(owner, new HashMap<>());
                    METHODS.put(owner, new ArrayList<>());
                } else if (sides[0].contains("(")) {
                    final String plain = sides[0].substring(sides[0].lastIndexOf(' ') + 1);
                    final String name = plain.substring(0, plain.indexOf('('));
                    final String params = plain.substring(plain.indexOf('(') + 1, plain.length() - 1);
                    METHODS.get(owner).add(new String[] {name, sides[1], params});
                } else {
                    FIELDS.get(owner).put(sides[1], sides[0].substring(sides[0].lastIndexOf(' ') + 1));
                }
            }
        }
    }

    static Class<?> type(final String plain) throws Exception {
        return Class.forName(OBF.getOrDefault(plain, plain));
    }

    static Field field(final Class<?> owner, final String plain) throws Exception {
        for (final Map.Entry<String, String> entry : FIELDS.get(owner.getName()).entrySet()) {
            if (entry.getValue().equals(plain)) {
                final Field field = owner.getDeclaredField(entry.getKey());
                field.setAccessible(true);
                return field;
            }
        }
        throw new NoSuchFieldException(plain);
    }

    // Call the method that has this plain name in the class "from" or in a class above it.
    static Object call(final Object target, final Class<?> from, final String plain, final Object... args) throws Exception {
        for (Class<?> owner = from; owner != null; owner = owner.getSuperclass()) {
            final List<String[]> known = METHODS.get(owner.getName());
            if (known == null) continue;
            for (final String[] entry : known) {
                if (!entry[0].equals(plain)) continue;
                for (final Method method : owner.getDeclaredMethods()) {
                    if (method.getName().equals(entry[1]) && parameters(method).equals(entry[2])
                            && accepts(method.getParameterTypes(), args)) {
                        method.setAccessible(true);
                        // A call on the object uses the method of its own class, if the class has one.
                        return method.invoke(target, args);
                    }
                }
            }
        }
        throw new NoSuchMethodException(plain);
    }

    // The parameter types of a method, with the plain names, as in the mappings.
    static String parameters(final Method method) {
        final StringBuilder text = new StringBuilder();
        for (final Class<?> type : method.getParameterTypes()) {
            Class<?> item = type;
            String suffix = "";
            for (; item.isArray(); item = item.getComponentType()) suffix += "[]";
            if (text.length() > 0) text.append(',');
            text.append(PLAIN.getOrDefault(item.getName(), item.getName())).append(suffix);
        }
        return text.toString();
    }

    static Object attempt(final Object target, final Class<?> from, final String plain, final Object... args) {
        try {
            return call(target, from, plain, args);
        } catch (final Throwable e) {
            final Throwable cause = e.getCause() == null ? e : e.getCause();
            return "error: " + cause;
        }
    }

    static boolean accepts(final Class<?>[] types, final Object[] args) {
        if (types.length != args.length) return false;
        for (int i = 0; i < types.length; i++) {
            if (args[i] == null) continue;
            final Class<?> type = types[i];
            final Class<?> have = args[i].getClass();
            final boolean primitive = type == int.class && have == Integer.class || type == long.class && have == Long.class
                    || type == float.class && have == Float.class || type == double.class && have == Double.class
                    || type == boolean.class && have == Boolean.class;
            if (!primitive && !type.isAssignableFrom(have)) return false;
        }
        return true;
    }

    // All the fields of an object and of the classes above it, with the plain names.
    static Map<String, Object> fields(final Object object, final int depth) throws Exception {
        final Map<String, Object> result = new LinkedHashMap<>();
        for (Class<?> owner = object.getClass(); owner != null && FIELDS.containsKey(owner.getName()); owner = owner.getSuperclass()) {
            for (final Field field : owner.getDeclaredFields()) {
                if (Modifier.isStatic(field.getModifiers())) continue;
                field.setAccessible(true);
                final String plain = FIELDS.get(owner.getName()).getOrDefault(field.getName(), field.getName());
                result.put(plain, simple(field.get(object), depth));
            }
        }
        return result;
    }

    // Change a value to numbers, texts, lists, and maps.
    static Object simple(final Object value, final int depth) throws Exception {
        if (value == null || value instanceof Number || value instanceof Boolean || value instanceof String) return value;
        if (value instanceof Enum) return value.toString();
        if (value.getClass().isArray()) {
            final List<Object> list = new ArrayList<>();
            for (int i = 0; i < Array.getLength(value); i++) list.add(simple(Array.get(value, i), depth));
            return list;
        }
        if (value instanceof Collection) {
            final List<Object> list = new ArrayList<>();
            for (final Object item : (Collection<?>) value) list.add(simple(item, depth));
            return list;
        }
        if (value instanceof Map) {
            final Map<String, Object> map = new LinkedHashMap<>();
            for (final Map.Entry<?, ?> entry : ((Map<?, ?>) value).entrySet()) {
                map.put(String.valueOf(entry.getKey()), simple(entry.getValue(), depth));
            }
            return map;
        }
        final String plain = PLAIN.get(value.getClass().getName());
        if (plain == null) return value.getClass().getName();
        if (plain.equals("com.mojang.math.Vector3f") || plain.equals("net.minecraft.world.phys.Vec3")) {
            final List<Object> list = new ArrayList<>();
            for (final String axis : new String[] {"x", "y", "z"}) list.add(field(value.getClass(), axis).get(value));
            return list;
        }
        return depth > 0 && plain.startsWith(PKG + "dimension.") ? fields(value, depth - 1) : plain;
    }

    static void json(final StringBuilder out, final Object value) throws Exception {
        final Object v = simple(value, 0);
        if (v == null || v instanceof Boolean) {
            out.append(v);
        } else if (v instanceof Number) {
            final double d = ((Number) v).doubleValue();
            out.append(Double.isNaN(d) || Double.isInfinite(d) ? "null" : v.toString());
        } else if (v instanceof List) {
            out.append('[');
            String comma = "";
            for (final Object item : (List<?>) v) {
                out.append(comma);
                json(out, item);
                comma = ",";
            }
            out.append(']');
        } else if (v instanceof Map) {
            out.append('{');
            String comma = "";
            for (final Map.Entry<?, ?> entry : ((Map<?, ?>) v).entrySet()) {
                out.append(comma);
                json(out, entry.getKey().toString());
                out.append(':');
                json(out, entry.getValue());
                comma = ",";
            }
            out.append('}');
        } else {
            out.append('"');
            for (final char c : v.toString().toCharArray()) {
                if (c == '"' || c == '\\') out.append('\\').append(c);
                else if (c < 0x20) out.append(String.format("\\u%04x", (int) c));
                else out.append(c);
            }
            out.append('"');
        }
    }

}
