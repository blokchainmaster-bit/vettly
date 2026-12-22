# Vettly hero scene for Blender (Cycles).
# Silver Pons coins roll along a raised track on glass pillars, pass through a glass fin's pill arch,
# and leave as reeded gold coins with an engraved V. The loop is seamless: each coin moves exactly one
# coin spacing per loop, and the coin radius is chosen so that spacing is one full turn.
#
# Run:  blender -b -P hero.py -- [--still FRAME] [--pct 50] [--samples 32] [--out DIR] [--save]
import bpy, bmesh, math, sys, os
import numpy as np
from mathutils import Vector, Matrix, Quaternion

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
def arg(name, default=None, cast=str):
    return cast(argv[argv.index(name) + 1]) if name in argv else default
STILL = arg("--still", None, int)
PCT = arg("--pct", 100, int)
SAMPLES = arg("--samples", 64, int)
OUT = arg("--out", os.path.join(os.path.dirname(os.path.abspath(__file__)), "out"))
FRAMES = arg("--frames", 96, int)

# ---------------------------------------------------------------- reset
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
bpy.context.preferences.edit.keyframe_new_interpolation_type = "LINEAR"

# ---------------------------------------------------------------- path
CTRL = [(-26, -15), (-15, -9), (-8, -5.4), (-2, -2.4), (3.5, 0.4), (8.2, 3.2), (10.6, 6.6), (9.4, 10.6), (7.2, 15), (6.2, 21), (5.8, 32)]
def catmull(pts, per=60):
    P = [Vector((x, y, 0)) for x, y in pts]
    P = [P[0] * 2 - P[1]] + P + [P[-1] * 2 - P[-2]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for k in range(per):
            t = k / per
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3))
    out.append(P[-2].copy())
    return out
dense = catmull(CTRL)
cum = [0.0]
for a, b in zip(dense, dense[1:]):
    cum.append(cum[-1] + (b - a).length)
LEN = cum[-1]
def at(d):
    d = max(0.0, min(LEN - 1e-6, d))
    lo, hi = 0, len(cum) - 1
    while hi - lo > 1:
        m = (lo + hi) // 2
        if cum[m] <= d: lo = m
        else: hi = m
    f = (d - cum[lo]) / max(1e-9, cum[hi] - cum[lo])
    p = dense[lo].lerp(dense[hi], f)
    t = (dense[hi] - dense[lo]).normalized()
    s = Vector((0, 0, 1)).cross(t).normalized()
    return p, t, s

H = 2.7          # track top
W = 1.45         # half width
LANE = 0.62      # coin lane offset toward +s
N = 14           # coins on the track
SP = LEN / N     # spacing
TURNS = max(1, round(SP / (2 * math.pi * 0.85)))   # whole turns per spacing keeps the loop seamless
R = SP / (2 * math.pi * TURNS)
TH = 0.11
print(f"track length {LEN:.2f}, spacing {SP:.2f}, coin radius {R:.3f}")

# ---------------------------------------------------------------- materials
def mat(name):
    m = bpy.data.materials.new(name); m.use_nodes = True
    return m, m.node_tree.nodes, m.node_tree.links
def principled(nodes):
    return nodes.get("Principled BSDF")

floor_m, n, l = mat("floor")
b = principled(n); b.inputs["Base Color"].default_value = (0.70, 0.655, 0.63, 1); b.inputs["Roughness"].default_value = 0.9

slab_m, n, l = mat("slab")
b = principled(n); b.inputs["Base Color"].default_value = (0.92, 0.89, 0.87, 1); b.inputs["Roughness"].default_value = 0.32
b.inputs["Coat Weight"].default_value = 0.4; b.inputs["Coat Roughness"].default_value = 0.2

trim_m, n, l = mat("trim")
b = principled(n); b.inputs["Base Color"].default_value = (0.88, 0.74, 0.56, 1); b.inputs["Metallic"].default_value = 0.7; b.inputs["Roughness"].default_value = 0.3

def glass(name, tint, absorb, density):
    m, n, l = mat(name)
    b = principled(n)
    b.inputs["Base Color"].default_value = (*tint, 1)
    b.inputs["Transmission Weight"].default_value = 1.0
    b.inputs["Roughness"].default_value = 0.02
    b.inputs["IOR"].default_value = 1.46
    b.inputs["Coat Weight"].default_value = 0.3
    out = n.get("Material Output")
    vol = n.new("ShaderNodeVolumeAbsorption"); vol.inputs["Color"].default_value = (*absorb, 1); vol.inputs["Density"].default_value = density
    l.new(vol.outputs[0], out.inputs["Volume"])
    # tinted, mostly transparent shadows instead of black caustic-less ones
    lp = n.new("ShaderNodeLightPath"); tr = n.new("ShaderNodeBsdfTransparent"); tr.inputs[0].default_value = (0.86, 0.74, 0.98, 1)
    mix = n.new("ShaderNodeMixShader")
    l.new(lp.outputs["Is Shadow Ray"], mix.inputs[0]); l.new(b.outputs[0], mix.inputs[1]); l.new(tr.outputs[0], mix.inputs[2])
    l.new(mix.outputs[0], out.inputs["Surface"])
    return m
glass_m = glass("glass", (0.8, 0.68, 1.0), (0.85, 0.75, 1.0), 0.03)
glass_m.node_tree.nodes.get("Principled BSDF").inputs["Emission Color"].default_value = (0.62, 0.48, 1.0, 1)
glass_m.node_tree.nodes.get("Principled BSDF").inputs["Emission Strength"].default_value = 0.12
band_m = glass("band", (0.72, 0.6, 1.0), (0.55, 0.38, 1.0), 1.6)
fin_m = glass("fin", (0.88, 0.84, 1.0), (0.6, 0.6, 1.0), 0.9)

# coin material: silver -> gold driven by the object's "gold" property
coin_m, n, l = mat("coin")
out = n.get("Material Output"); n.remove(principled(n))
attr = n.new("ShaderNodeAttribute"); attr.attribute_type = "OBJECT"; attr.attribute_name = "gold"
silver = n.new("ShaderNodeBsdfPrincipled")
silver.inputs["Base Color"].default_value = (0.78, 0.77, 0.78, 1); silver.inputs["Metallic"].default_value = 0.75; silver.inputs["Roughness"].default_value = 0.3
gold = n.new("ShaderNodeBsdfPrincipled")
gold.inputs["Base Color"].default_value = (1.0, 0.70, 0.40, 1); gold.inputs["Metallic"].default_value = 1.0; gold.inputs["Roughness"].default_value = 0.22
mix = n.new("ShaderNodeMixShader")
l.new(attr.outputs["Fac"], mix.inputs[0]); l.new(silver.outputs[0], mix.inputs[1]); l.new(gold.outputs[0], mix.inputs[2]); l.new(mix.outputs[0], out.inputs["Surface"])
# engraved V on the caps
SZ = 1024
img = bpy.data.images.new("vmark", SZ, SZ, float_buffer=True)
yy, xx = np.mgrid[0:SZ, 0:SZ] / (SZ - 1)
def seg(ax, ay, bx, by):
    px, py = xx - ax, yy - ay; vx, vy = bx - ax, by - ay
    t = np.clip((px * vx + py * vy) / (vx * vx + vy * vy), 0, 1)
    return np.hypot(px - t * vx, py - t * vy)
d = np.minimum(seg(0.36, 0.64, 0.47, 0.36), seg(0.47, 0.36, 0.65, 0.68))
h = np.where(d < 0.028, 0.0, 1.0)
rr = np.hypot(xx - 0.5, yy - 0.5)
h = np.where(np.abs(rr - 0.455) < 0.006, 0.0, h)
px = np.ones((SZ, SZ, 4), dtype=np.float32); px[..., 0] = px[..., 1] = px[..., 2] = h
img.pixels.foreach_set(px.ravel()); img.pack()
tc = n.new("ShaderNodeTexCoord")
mp = n.new("ShaderNodeMapping"); mp.inputs["Location"].default_value = (0.5, 0.5, 0); mp.inputs["Scale"].default_value = (1 / (2 * R), 1 / (2 * R), 1)
l.new(tc.outputs["Object"], mp.inputs["Vector"])
tex = n.new("ShaderNodeTexImage"); tex.image = img; tex.interpolation = "Cubic"; tex.extension = "CLIP"
l.new(mp.outputs[0], tex.inputs["Vector"])
geo = n.new("ShaderNodeNewGeometry")
vt = n.new("ShaderNodeVectorTransform"); vt.vector_type = "NORMAL"; vt.convert_from = "WORLD"; vt.convert_to = "OBJECT"
l.new(geo.outputs["Normal"], vt.inputs[0])
sep = n.new("ShaderNodeSeparateXYZ"); l.new(vt.outputs[0], sep.inputs[0])
absz = n.new("ShaderNodeMath"); absz.operation = "ABSOLUTE"; l.new(sep.outputs["Z"], absz.inputs[0])
cap = n.new("ShaderNodeMath"); cap.operation = "GREATER_THAN"; cap.inputs[1].default_value = 0.9; l.new(absz.outputs[0], cap.inputs[0])
side = n.new("ShaderNodeMath"); side.operation = "LESS_THAN"; side.inputs[1].default_value = 0.3; l.new(absz.outputs[0], side.inputs[0])
# V height only on gold caps
m1 = n.new("ShaderNodeMath"); m1.operation = "MULTIPLY"; l.new(cap.outputs[0], m1.inputs[0]); l.new(attr.outputs["Fac"], m1.inputs[1])
inv = n.new("ShaderNodeMath"); inv.operation = "SUBTRACT"; inv.inputs[0].default_value = 1.0; l.new(tex.outputs["Color"], inv.inputs[1])
vh = n.new("ShaderNodeMath"); vh.operation = "MULTIPLY"; l.new(inv.outputs[0], vh.inputs[0]); l.new(m1.outputs[0], vh.inputs[1])
neg = n.new("ShaderNodeMath"); neg.operation = "MULTIPLY"; neg.inputs[1].default_value = -1.0; l.new(vh.outputs[0], neg.inputs[0])
bump1 = n.new("ShaderNodeBump"); bump1.inputs["Strength"].default_value = 1.0; bump1.inputs["Distance"].default_value = 0.04
l.new(neg.outputs[0], bump1.inputs["Height"])
# reeded edge on gold
grad = n.new("ShaderNodeTexGradient"); grad.gradient_type = "RADIAL"; l.new(tc.outputs["Object"], grad.inputs["Vector"])
mul = n.new("ShaderNodeMath"); mul.operation = "MULTIPLY"; mul.inputs[1].default_value = 2 * math.pi * 140; l.new(grad.outputs["Fac"], mul.inputs[0])
sin = n.new("ShaderNodeMath"); sin.operation = "SINE"; l.new(mul.outputs[0], sin.inputs[0])
m2 = n.new("ShaderNodeMath"); m2.operation = "MULTIPLY"; l.new(side.outputs[0], m2.inputs[0]); l.new(attr.outputs["Fac"], m2.inputs[1])
rh = n.new("ShaderNodeMath"); rh.operation = "MULTIPLY"; l.new(sin.outputs[0], rh.inputs[0]); l.new(m2.outputs[0], rh.inputs[1])
bump2 = n.new("ShaderNodeBump"); bump2.inputs["Strength"].default_value = 0.5; bump2.inputs["Distance"].default_value = 0.01
l.new(rh.outputs[0], bump2.inputs["Height"]); l.new(bump1.outputs[0], bump2.inputs["Normal"])
l.new(bump2.outputs[0], silver.inputs["Normal"]); l.new(bump2.outputs[0], gold.inputs["Normal"])

# ---------------------------------------------------------------- geometry helpers
def new_obj(name, me, m):
    o = bpy.data.objects.new(name, me); scene.collection.objects.link(o)
    if m: o.data.materials.append(m)
    return o

STEPS = 900
FR = [at(LEN * i / STEPS) for i in range(STEPS + 1)]
def sweep(name, profile, m, closed=True):
    """Sweep a 2D (side, up) profile along the track. Each profile edge is its own strip, so the
    shading is smooth along the track but crisp across the profile corners."""
    bm = bmesh.new()
    edges = list(zip(profile, profile[1:] + ([profile[0]] if closed else [])))
    for (a, b2) in edges:
        prev = None
        for p, t, s in FR:
            va = bm.verts.new(p + s * a[0] + Vector((0, 0, a[1])))
            vb = bm.verts.new(p + s * b2[0] + Vector((0, 0, b2[1])))
            if prev: bm.faces.new((prev[0], prev[1], vb, va))
            prev = (va, vb)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    for poly in me.polygons: poly.use_smooth = True
    return new_obj(name, me, m)

# floor
bpy.ops.mesh.primitive_plane_add(size=400, location=(0, 0, 0)); fl = bpy.context.object; fl.data.materials.append(floor_m)

# track
sweep("slab", [(-W, H - 0.16), (W, H - 0.16), (W, H - 0.02), (W - 0.03, H), (-W + 0.03, H), (-W, H - 0.02)], slab_m)
for sg in (1, -1):
    sweep(f"trim{sg}", [(sg * (W - 0.01), H - 0.06), (sg * (W + 0.03), H - 0.06), (sg * (W + 0.03), H + 0.006), (sg * (W - 0.01), H + 0.006)], trim_m)
sweep("groove", [(LANE - 0.022, H + 0.001), (LANE + 0.022, H + 0.001), (LANE + 0.022, H + 0.007), (LANE - 0.022, H + 0.007)], trim_m)
sweep("band", [(-W + 0.01, H - 0.16), (W - 0.01, H - 0.16), (W - 0.05, H - 0.62), (-W + 0.05, H - 0.62)], band_m)

# gate position
gd = min(range(STEPS + 1), key=lambda i: (FR[i][0] - Vector((-0.6, -1.9, 0))).length) / STEPS * LEN
gp, gt, gs = at(gd)
GM = Matrix(((gs.x, -gt.x, 0, gp.x), (gs.y, -gt.y, 0, gp.y), (0, 0, 1, 0), (0, 0, 0, 1)))  # local X=side, Y=-tangent, Z=up

def bez(p0, p1, p2, p3, n=48):
    return [tuple((1 - t) ** 3 * Vector(p0) + 3 * (1 - t) ** 2 * t * Vector(p1) + 3 * (1 - t) * t * t * Vector(p2) + t ** 3 * Vector(p3)) for t in [i / n for i in range(n + 1)]]
L = LANE
wl, wr = L - R - 0.14, L + R + 0.14
wR = (wr - wl) / 2; wTop = H + 2 * R + 0.3; cy = wTop - wR; cx = (wl + wr) / 2
outline = bez((L - 1.2, H), (L - 1.3, H + 2.2), (L - 0.3, H + 3.9), (L + 1.7, H + 5.0))
outline += bez((L + 1.7, H + 5.0), (L + 0.9, H + 3.4), (L + 1.35, H + 1.8), (L + 1.25, H))[1:]
outline += [(wr, H), (wr, cy)]
outline += [(cx + wR * math.cos(a), cy + wR * math.sin(a)) for a in [math.pi * i / 40 for i in range(1, 40)]]
outline += [(wl, cy), (wl, H)]
bm = bmesh.new()
vs = [bm.verts.new((x, 0, y)) for x, y in outline]
bm.faces.new(vs)
me = bpy.data.meshes.new("fin"); bm.to_mesh(me); bm.free()
fin = new_obj("fin", me, fin_m); fin.matrix_world = GM
sol = fin.modifiers.new("solid", "SOLIDIFY"); sol.thickness = 0.2; sol.offset = 0
bev = fin.modifiers.new("bevel", "BEVEL"); bev.width = 0.05; bev.segments = 4; bev.limit_method = "ANGLE"
for p in me.polygons: p.use_smooth = True
# the small pill arch around the coin lane
cu = bpy.data.curves.new("arch", "CURVE"); cu.dimensions = "3D"; cu.bevel_depth = 0.075; cu.bevel_resolution = 6
sp = cu.splines.new("POLY")
pts = [(wl, H - 0.01), (wl, cy)] + [(cx - wR * math.cos(a), cy + wR * math.sin(a)) for a in [math.pi * i / 40 for i in range(1, 40)]] + [(wr, cy), (wr, H - 0.01)]
sp.points.add(len(pts) - 1)
for i, (x, y) in enumerate(pts): sp.points[i].co = (x, 0, y, 1)
arch = bpy.data.objects.new("arch", cu); scene.collection.objects.link(arch); arch.data.materials.append(fin_m)
arch.matrix_world = GM @ Matrix.Diagonal((1, 3.0, 1, 1))

# pillars: lathe squashed to a rounded square
PROF = [(0, 0), (0.86, 0), (0.88, 0.06), (0.84, 0.18), (0.66, 0.34), (0.4, 0.6), (0.3, 0.85), (0.27, H - 1.05), (0.36, H - 0.84), (0.7, H - 0.68), (0.8, H - 0.62), (0, H - 0.62)]
def pillar(name, p, t):
    bm = bmesh.new(); SEGS = 64; rings = []
    ang = math.atan2(t.y, t.x)
    for r, y in PROF:
        ring = []
        for k in range(SEGS):
            a = 2 * math.pi * k / SEGS
            kk = 1 / (abs(math.cos(a)) ** 5 + abs(math.sin(a)) ** 5) ** (1 / 5)
            x, z = r * kk * math.cos(a), r * kk * math.sin(a)
            ring.append(bm.verts.new((p.x + x * math.cos(ang) - z * math.sin(ang), p.y + x * math.sin(ang) + z * math.cos(ang), y)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        for k in range(SEGS):
            a, b2, c, d2 = rings[i][k], rings[i][(k + 1) % SEGS], rings[i + 1][(k + 1) % SEGS], rings[i + 1][k]
            if len({a, b2, c, d2}) == 4: bm.faces.new((a, b2, c, d2))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    for poly in me.polygons: poly.use_smooth = True
    return new_obj(name, me, glass_m)
dd = 3.0
while dd < LEN - 2:
    if abs(dd - gd) > 2.2:
        p, t, s = at(dd); pillar(f"pillar{int(dd)}", p, t)
    dd += 6.5

# ---------------------------------------------------------------- coins + animation
bpy.ops.mesh.primitive_cylinder_add(vertices=160, radius=R, depth=TH)
proto = bpy.context.object; proto.data.materials.append(coin_m)
for p in proto.data.polygons: p.use_smooth = True
bv = proto.modifiers.new("bevel", "BEVEL"); bv.width = 0.012; bv.segments = 3; bv.limit_method = "ANGLE"
proto_mesh = proto.data; bpy.data.objects.remove(proto)

scene.frame_start, scene.frame_end = 1, FRAMES
scene.render.fps = 24
coins = []
for i in range(N):
    o = bpy.data.objects.new(f"coin{i}", proto_mesh); scene.collection.objects.link(o)
    bv = o.modifiers.new("bevel", "BEVEL"); bv.width = 0.012; bv.segments = 3; bv.limit_method = "ANGLE"
    o.rotation_mode = "QUATERNION"; o["gold"] = 0.0
    coins.append(o)

def pose(dist):
    p, t, s = at(dist)
    up = Vector((0, 0, 1))
    base = Matrix((t, up, -s)).transposed()            # local X=t, Y=up, Z=-s (coin axis across the track)
    roll = Matrix.Rotation(-dist / R, 3, "Z")
    lean = 0.07 * math.sin(dist * 0.9)
    tilt = Matrix.Rotation(lean, 3, t)
    rot = tilt @ base @ roll
    centre = p + s * LANE + up * H + tilt @ Vector((0, 0, R))
    g = min(1.0, max(0.0, (dist - (gd - 0.05)) / 0.12))
    return centre, rot.to_quaternion(), g

for f in range(FRAMES + 1):
    frame = f + 1
    for i, o in enumerate(coins):
        dist = (i + f / FRAMES) * SP
        c, q, g = pose(dist)
        if f and o.rotation_quaternion.dot(q) < 0: q.negate()
        o.location = c; o.rotation_quaternion = q; o["gold"] = g
        o.keyframe_insert("location", frame=frame); o.keyframe_insert("rotation_quaternion", frame=frame); o.keyframe_insert('["gold"]', frame=frame)

# ---------------------------------------------------------------- light, world, camera
world = bpy.data.worlds.new("world"); scene.world = world; world.use_nodes = True
bg = world.node_tree.nodes.get("Background"); bg.inputs[0].default_value = (0.78, 0.74, 0.72, 1); bg.inputs[1].default_value = 0.8
sun = bpy.data.lights.new("sun", "SUN"); sun.energy = 3.0; sun.angle = math.radians(9); sun.color = (1.0, 0.95, 0.9)
so = bpy.data.objects.new("sun", sun); scene.collection.objects.link(so)
so.rotation_euler = (Vector((-12, 9, 17)).normalized() * -1).to_track_quat("-Z", "Y").to_euler()
area = bpy.data.lights.new("fill", "AREA"); area.energy = 900; area.size = 14; area.color = (0.92, 0.9, 1.0)
ao = bpy.data.objects.new("fill", area); scene.collection.objects.link(ao); ao.location = (14, -16, 14)
ao.rotation_euler = (Vector((0, 0, 2)) - ao.location).to_track_quat("-Z", "Y").to_euler()

cam = bpy.data.cameras.new("cam"); cam.sensor_fit = "VERTICAL"; cam.sensor_height = 24
cam.lens = 12 / math.tan(math.radians(12.5))
cam.dof.use_dof = True; cam.dof.aperture_fstop = 4.0
co = bpy.data.objects.new("cam", cam); scene.collection.objects.link(co); scene.camera = co
target = Vector((-4.2, 3.6, 2.2))
co.location = target + (Vector((-15.5, -30, 18)) - target) * 0.82
co.rotation_euler = (target - co.location).to_track_quat("-Z", "Y").to_euler()
cam.dof.focus_distance = (Vector((gp.x, gp.y, H)) - co.location).length

# ---------------------------------------------------------------- render settings
scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
try:
    prefs.compute_device_type = "METAL"; prefs.get_devices()
    for d in prefs.devices: d.use = True
    scene.cycles.device = "GPU"
except Exception as e:
    print("GPU unavailable, using CPU:", e)
scene.cycles.samples = SAMPLES
scene.cycles.use_adaptive_sampling = True; scene.cycles.adaptive_threshold = 0.02
scene.cycles.use_denoising = True; scene.cycles.denoiser = "OPENIMAGEDENOISE"
scene.cycles.max_bounces = 12; scene.cycles.transmission_bounces = 12; scene.cycles.glossy_bounces = 6; scene.cycles.diffuse_bounces = 3
scene.cycles.caustics_reflective = False; scene.cycles.caustics_refractive = False
scene.render.resolution_x, scene.render.resolution_y = 1600, 1000
scene.render.resolution_percentage = PCT
scene.view_settings.view_transform = "Standard"; scene.view_settings.exposure = 0.0
scene.render.image_settings.file_format = "PNG"
os.makedirs(OUT, exist_ok=True)

# ---------------------------------------------------------------- hybrid web hero: plate + scene data
WEBHERO = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "web", "hero")
def b2t(v):  # Blender (x, y, z) -> three.js (x, z, -y)
    return [round(v[0], 4), round(v[2], 4), round(-v[1], 4)]
if "--export" in argv:
    import json
    os.makedirs(WEBHERO, exist_ok=True)
    K = 1400
    path = [b2t(at(LEN * i / K)[0]) for i in range(K + 1)]
    data = {
        "len": LEN, "H": H, "W": W, "lane": LANE, "R": R, "TH": TH, "gate": gd, "spacing": SP,
        "path": path,
        "cam": {"pos": b2t(co.location), "target": b2t(target), "fov": 25, "aspect": 1.6},
        "sun": b2t(Vector((-12, 9, 17)).normalized()),
        "gateBasis": {"p": b2t(gp), "s": b2t(gs), "t": b2t(gt)},
        "fin": [[round(x, 4), round(y, 4)] for x, y in outline],
        "arch": [[round(x, 4), round(y, 4)] for x, y in pts],
    }
    with open(os.path.join(WEBHERO, "scene.json"), "w") as f: json.dump(data, f)
    print("exported scene.json")
if "--plate" in argv:
    for o in coins: o.hide_render = True
    scene.frame_set(1)
    scene.render.filepath = os.path.join(OUT, "plate.png")
    bpy.ops.render.render(write_still=True)
    print("plate rendered")
if "--save" in argv:
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(os.path.dirname(os.path.abspath(__file__)), "hero.blend"))
if STILL is not None:
    scene.frame_set(STILL)
    scene.render.filepath = os.path.join(OUT, f"still_{STILL:03d}.png")
    bpy.ops.render.render(write_still=True)
elif "--anim" in argv:
    scene.render.filepath = os.path.join(OUT, "f_")
    bpy.ops.render.render(animation=True)
