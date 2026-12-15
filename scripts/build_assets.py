#!/usr/bin/env python3
"""
Compile extracted Unity Crosswalk VR assets & 28 scenes into a compact,
right-handed Three.js web bundle in public/game-data/.

Coordinate conversion (Unity LH Y-up -> Three.js RH Y-up via Z-reflection S=diag(1,1,-1)):
  - Point/Vertex: (x, y, z) -> (x, y, -z)
  - Normal:       (x, y, z) -> (x, y, -z)
  - Triangles:    (i0, i1, i2) -> (i0, i2, i1)
  - Matrix 4x4:   M_three = S @ M_unity @ S  (stored column-major for Three.js)
  - Quaternion:   (x, y, z, w) -> (-x, -y, z, w)
This maps Unity +Z forward -> Three.js -Z forward, keeping +X right and +Y up!
"""

import json
import math
import pathlib
import shutil
import struct
import subprocess
from collections import defaultdict
import numpy as np
from PIL import Image

EXT_DIR = pathlib.Path("/Users/jbaffico/.t3/scratch/2026-12-14-if-i-plug-in-an-f1b58111/extracted")
OUT_DIR = pathlib.Path("/Users/jbaffico/Personal/crosswalk-vr/public/game-data")

S4 = np.diag([1.0, 1.0, -1.0, 1.0])


def quat_to_mat4(q):
    x, y, z, w = q
    n = math.sqrt(x * x + y * y + z * z + w * w)
    if n > 1e-8:
        x, y, z, w = x / n, y / n, z / n, w / n
    else:
        x, y, z, w = 0.0, 0.0, 0.0, 1.0
    m = np.eye(4, dtype=np.float64)
    m[0, 0] = 1 - 2 * (y * y + z * z)
    m[0, 1] = 2 * (x * y - z * w)
    m[0, 2] = 2 * (x * z + y * w)
    m[1, 0] = 2 * (x * y + z * w)
    m[1, 1] = 1 - 2 * (x * x + z * z)
    m[1, 2] = 2 * (y * z - x * w)
    m[2, 0] = 2 * (x * z - y * w)
    m[2, 1] = 2 * (y * z + x * w)
    m[2, 2] = 1 - 2 * (x * x + y * y)
    return m


def trs_mat4(pos, quat, scale):
    m = quat_to_mat4(quat)
    m[:3, 0] *= scale[0]
    m[:3, 1] *= scale[1]
    m[:3, 2] *= scale[2]
    m[:3, 3] = pos
    return m


def unity_mat_to_three_col_major(m_unity):
    m_three = S4 @ m_unity @ S4
    # Three.js Matrix4.fromArray expects column-major order
    return [round(float(v), 5) for v in m_three.T.flatten()]


def unity_pos_to_three(p):
    return [round(float(p[0]), 4), round(float(p[1]), 4), round(float(-p[2]), 4)]


def unity_quat_to_three(q):
    return [round(float(-q[0]), 5), round(float(-q[1]), 5), round(float(q[2]), 5), round(float(q[3]), 5)]


def parse_obj_to_buffers(obj_path: pathlib.Path):
    """Parse Unity OBJ (with submesh_N groups) into RH Three.js vertex/index arrays."""
    raw_v = []
    raw_vt = []
    raw_vn = []
    submeshes = defaultdict(list)
    cur_sub = 0

    for line in obj_path.read_text(errors="replace").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("v "):
            parts = line.split()
            raw_v.append((float(parts[1]), float(parts[2]), -float(parts[3])))
        elif line.startswith("vt "):
            parts = line.split()
            raw_vt.append((float(parts[1]), float(parts[2])))
        elif line.startswith("vn "):
            parts = line.split()
            raw_vn.append((float(parts[1]), float(parts[2]), -float(parts[3])))
        elif line.startswith("g "):
            gname = line[2:].strip()
            if "submesh_" in gname:
                try:
                    cur_sub = int(gname.split("submesh_")[-1])
                except ValueError:
                    cur_sub = 0
        elif line.startswith("f "):
            toks = line.split()[1:]
            face = []
            for tok in toks:
                pieces = tok.split("/")
                vi = int(pieces[0]) - 1 if pieces[0] else -1
                vti = int(pieces[1]) - 1 if len(pieces) > 1 and pieces[1] else -1
                vni = int(pieces[2]) - 1 if len(pieces) > 2 and pieces[2] else -1
                face.append((vi, vti, vni))
            # Fan-triangulate and reverse winding (i0, i2, i1) for Z-reflection
            for i in range(1, len(face) - 1):
                submeshes[cur_sub].append((face[0], face[i + 1], face[i]))

    vert_map = {}
    positions = []
    normals = []
    uvs = []
    indices = []
    groups = []

    has_vn = len(raw_vn) > 0
    has_vt = len(raw_vt) > 0

    for sub_idx in sorted(submeshes.keys()):
        tris = submeshes[sub_idx]
        start = len(indices)
        for tri in tris:
            # Compute flat normal fallback if needed
            if not has_vn:
                p0 = np.array(raw_v[tri[0][0]])
                p1 = np.array(raw_v[tri[1][0]])
                p2 = np.array(raw_v[tri[2][0]])
                fn = np.cross(p1 - p0, p2 - p0)
                nl = np.linalg.norm(fn)
                fn = (fn / nl) if nl > 1e-8 else np.array([0.0, 1.0, 0.0])
                fn_t = (round(float(fn[0]), 4), round(float(fn[1]), 4), round(float(fn[2]), 4))
            else:
                fn_t = None

            for (vi, vti, vni) in tri:
                key = (vi, vti, vni) if has_vn else (vi, vti, fn_t)
                idx = vert_map.get(key)
                if idx is None:
                    idx = len(positions) // 3
                    vert_map[key] = idx
                    v = raw_v[vi]
                    positions.extend(v)
                    if has_vn and 0 <= vni < len(raw_vn):
                        normals.extend(raw_vn[vni])
                    elif fn_t is not None:
                        normals.extend(fn_t)
                    else:
                        normals.extend((0.0, 1.0, 0.0))
                    if has_vt and 0 <= vti < len(raw_vt):
                        uvs.extend(raw_vt[vti])
                    else:
                        uvs.extend((0.0, 0.0))
                indices.append(idx)
        count = len(indices) - start
        if count > 0:
            groups.append({"start": start, "count": count, "materialIndex": sub_idx})

    return (
        np.array(positions, dtype=np.float32),
        np.array(normals, dtype=np.float32),
        np.array(uvs, dtype=np.float32),
        np.array(indices, dtype=np.uint32),
        groups,
    )


def build_meshes():
    print("Compiling meshes into binary pack...")
    mesh_index_raw = json.loads((EXT_DIR / "meshes/_index.json").read_text())
    # Collect all OBJ paths
    obj_files = {}
    for p in sorted((EXT_DIR / "meshes").glob("*.obj")):
        obj_files[p.stem] = p
        obj_files[f"meshes/{p.name}"] = p
    for p in sorted((EXT_DIR / "meshes/builtin").glob("*.obj")):
        obj_files[p.stem] = p
        obj_files[f"meshes/builtin/{p.name}"] = p

    # Map every unique file path once
    unique_files = sorted(set(obj_files.values()))
    bin_chunks = []
    byte_offset = 0
    meshes_meta = {}

    def append_array(arr: np.ndarray):
        nonlocal byte_offset
        # 4-byte align
        pad = (4 - (byte_offset % 4)) % 4
        if pad:
            bin_chunks.append(b"\x00" * pad)
            byte_offset += pad
        raw = arr.tobytes()
        off = byte_offset
        bin_chunks.append(raw)
        byte_offset += len(raw)
        return off, len(arr)

    for obj_p in unique_files:
        rel = str(obj_p.relative_to(EXT_DIR / "meshes")).replace("\\", "/")
        pos, nrm, uv, idx, groups = parse_obj_to_buffers(obj_p)
        if len(pos) == 0:
            continue
        pos_off, pos_len = append_array(pos)
        nrm_off, nrm_len = append_array(nrm)
        uv_off, uv_len = append_array(uv)
        use_u16 = int(idx.max()) < 65535 if len(idx) > 0 else True
        idx_arr = idx.astype(np.uint16) if use_u16 else idx.astype(np.uint32)
        idx_off, idx_len = append_array(idx_arr)

        # Compute AABB in RH space
        pts = pos.reshape(-1, 3)
        bmin = [round(float(x), 4) for x in pts.min(axis=0)]
        bmax = [round(float(x), 4) for x in pts.max(axis=0)]

        entry = {
            "pos": [pos_off, pos_len],
            "nrm": [nrm_off, nrm_len],
            "uv": [uv_off, uv_len],
            "idx": [idx_off, idx_len, 16 if use_u16 else 32],
            "groups": groups,
            "bounds": [bmin, bmax],
        }
        meshes_meta[rel] = entry

    (OUT_DIR / "meshes.bin").write_bytes(b"".join(bin_chunks))
    (OUT_DIR / "meshes.json").write_text(json.dumps(meshes_meta, separators=(",", ":")))
    print(f"  Packed {len(meshes_meta)} meshes -> meshes.bin ({byte_offset/1024:.1f} KB)")
    return meshes_meta


def build_textures_and_materials():
    print("Optimizing textures & compiling materials...")
    tex_out = OUT_DIR / "textures"
    tex_out.mkdir(parents=True, exist_ok=True)

    tex_file_map = {}  # unity texture name -> output filename
    for p in sorted((EXT_DIR / "textures").glob("*.png")):
        name = p.stem
        size_kb = p.stat().st_size / 1024
        im = Image.open(p)
        has_alpha = im.mode in ("RGBA", "LA") and (im.getextrema()[-1][0] < 255)
        if size_kb > 60 and not has_alpha:
            out_name = f"{name}.webp"
            im.convert("RGB").save(tex_out / out_name, "WEBP", quality=88, method=4)
        else:
            out_name = p.name
            shutil.copy2(p, tex_out / out_name)
        tex_file_map[name] = out_name
        tex_file_map[p.name] = out_name

    def to_rgba(val, default):
        if isinstance(val, list) and len(val) >= 3:
            return [float(val[0]), float(val[1]), float(val[2]), float(val[3]) if len(val) > 3 else 1.0]
        if isinstance(val, dict):
            return [float(val.get("r", default[0])), float(val.get("g", default[1])), float(val.get("b", default[2])), float(val.get("a", default[3]))]
        return list(default)

    raw_mats = json.loads((EXT_DIR / "meshes/materials.json").read_text())
    out_mats = {}
    for key, m in raw_mats.items():
        shader = m.get("shader") or "Standard"
        mc = to_rgba(m.get("main_color"), [1.0, 1.0, 1.0, 1.0])
        ec = to_rgba(m.get("emission_color"), [0.0, 0.0, 0.0, 1.0])
        tex = m.get("main_texture_name") or m.get("main_texture")
        tex_name = None
        if isinstance(tex, str) and tex:
            stem = pathlib.Path(tex).stem
            tex_name = tex_file_map.get(stem) or tex_file_map.get(tex)
        elif isinstance(tex, dict):
            tname = tex.get("name") or ""
            tex_name = tex_file_map.get(tname) or tex_file_map.get(pathlib.Path(tname).stem)

        alpha_mode = (m.get("alpha_mode") or "opaque").lower()
        is_unlit = shader.startswith("Unlit/") or "Sky" in shader
        is_transparent = (alpha_mode in ("transparent", "fade")) or ("Transparent" in shader) or (key == "transparent") or (mc[3] < 0.99)
        is_cutout = alpha_mode == "cutout"

        tiling = m.get("main_tex_tiling") or [1.0, 1.0]
        offset = m.get("main_tex_offset") or [0.0, 0.0]
        gloss = m.get("glossiness")
        metal = m.get("metallic")
        cutoff = m.get("cutoff")

        out_mats[key] = {
            "unlit": is_unlit,
            "color": [round(mc[0], 4), round(mc[1], 4), round(mc[2], 4)],
            "opacity": round(mc[3], 4),
            "emissive": [round(ec[0], 4), round(ec[1], 4), round(ec[2], 4)],
            "map": tex_name,
            "tiling": [round(float(tiling[0]), 4), round(float(tiling[1]), 4)],
            "offset": [round(float(offset[0]), 4), round(float(offset[1]), 4)],
            "transparent": is_transparent,
            "alphaTest": round(float(cutoff if cutoff is not None else 0.5), 3) if is_cutout else 0,
            "roughness": round(max(0.15, 1.0 - float(gloss if gloss is not None else 0.2)), 3),
            "metalness": round(float(metal if metal is not None else 0.0), 3),
            "doubleSide": key in ("leaves_palm", "SimpleSky") or "leaf" in (tex_name or "").lower(),
        }

    (OUT_DIR / "materials.json").write_text(json.dumps(out_mats, separators=(",", ":")))
    total_tex = sum(f.stat().st_size for f in tex_out.glob("*"))
    print(f"  Exported {len(list(tex_out.glob('*')))} textures ({total_tex/1024:.1f} KB) and {len(out_mats)} materials")


def build_audio_and_fonts():
    print("Copying audio & fonts...")
    aud_out = OUT_DIR / "audio"
    fnt_out = OUT_DIR / "fonts"
    aud_out.mkdir(parents=True, exist_ok=True)
    fnt_out.mkdir(parents=True, exist_ok=True)

    for mp3 in sorted((EXT_DIR / "audio").glob("*.mp3")):
        dst = aud_out / mp3.name
        if mp3.name == "RadioKid.mp3":
            # Re-encode long menu track at 96k for fast web loading
            subprocess.run(
                ["/opt/homebrew/bin/ffmpeg", "-y", "-v", "error", "-i", str(mp3), "-b:a", "96k", str(dst)],
                check=True,
            )
        else:
            shutil.copy2(mp3, dst)

    keep_fonts = [
        "Flappy-Bird.ttf",
        "FlappyBirdy.ttf",
        "EXO2-REGULAR.ttf",
        "OpenSans-ExtraBold.ttf",
        "OpenSansRegular.ttf",
        "OpenSansBold.ttf",
    ]
    for fn in keep_fonts:
        src = EXT_DIR / "fonts" / fn
        if src.exists():
            shutil.copy2(src, fnt_out / fn)

    aud_kb = sum(f.stat().st_size for f in aud_out.glob("*")) / 1024
    fnt_kb = sum(f.stat().st_size for f in fnt_out.glob("*")) / 1024
    print(f"  Audio: {aud_kb:.1f} KB | Fonts: {fnt_kb:.1f} KB")


def resolve_mesh_rel(mesh_info, meshes_meta):
    if not mesh_info:
        return None
    f = mesh_info.get("file") or ""
    if f.startswith("meshes/"):
        f = f[len("meshes/"):]
    if f in meshes_meta:
        return f
    name = mesh_info.get("name") or ""
    for cand in (f"{name}.obj", f"builtin/{name}.obj"):
        if cand in meshes_meta:
            return cand
    return None


def build_clouds(meshes_meta):
    prefabs = json.loads((EXT_DIR / "scenes/_prefabs_sharedassets0.json").read_text())
    clouds = []
    items = prefabs if isinstance(prefabs, list) else prefabs.get("prefabs", prefabs.get("hierarchy", []))
    for n in items:
        mf = next((c for c in n.get("components", []) if c.get("type") == "MeshFilter"), None)
        mr = next((c for c in n.get("components", []) if c.get("type") == "MeshRenderer"), None)
        if not mf or not mr:
            continue
        mesh_rel = resolve_mesh_rel(mf.get("mesh"), meshes_meta)
        mats = [m.get("material_key") or m.get("name") for m in mr.get("materials", [])]
        if mesh_rel:
            clouds.append({
                "name": n["name"],
                "mesh": mesh_rel,
                "materials": mats,
                "scale": [round(float(x), 4) for x in n.get("local_scale", [1, 1, 1])],
            })
    (OUT_DIR / "clouds.json").write_text(json.dumps(clouds, separators=(",", ":")))
    print(f"  Exported {len(clouds)} cloud prefabs")


def build_scenes(meshes_meta):
    print("Compiling all 28 scenes...")
    scenes_out = OUT_DIR / "scenes"
    scenes_out.mkdir(parents=True, exist_ok=True)

    scene_files = sorted((EXT_DIR / "scenes").glob("[0-9][0-9]_*.json"))
    index_list = []

    for sf in scene_files:
        raw = json.loads(sf.read_text())
        scene_name = raw["scene"]
        build_idx = raw["build_index"]

        # Pass 1: compute exact Unity world 4x4 matrices and index all nodes by id & component ref
        nodes_by_id = {}
        world_mats = {}
        parent_of = {}
        comp_to_go = {}

        def traverse_mats(nodes, parent_mat, parent_id=None):
            for n in nodes:
                nid = n["id"]
                nodes_by_id[nid] = n
                parent_of[nid] = parent_id
                lm = trs_mat4(n["local_position"], n["local_rotation"], n["local_scale"])
                wm = parent_mat @ lm
                world_mats[nid] = wm
                for c in n.get("components", []):
                    if "id" in c:
                        comp_to_go[c["id"]] = nid
                        comp_to_go[f"#{c['id']}"] = nid
                traverse_mats(n.get("children", []), wm, nid)

        traverse_mats(raw["hierarchy"], np.eye(4, dtype=np.float64))

        # Helper to find MovementPath waypoints
        def extract_path(path_go_id):
            pnode = nodes_by_id.get(path_go_id)
            if not pnode:
                return None
            mp = next((c for c in pnode.get("components", []) if c.get("class") == "MovementPath"), None)
            if not mp:
                return None
            fields = mp.get("fields", {})
            seq = fields.get("PathSequence") or []
            pts = []
            for ref in seq:
                go_id = ref.get("go") if isinstance(ref, dict) else None
                if go_id in world_mats:
                    wp = world_mats[go_id][:3, 3]
                    pts.append(unity_pos_to_three(wp))
            return {
                "points": pts,
                "pathType": int(fields.get("PathType", 1)),
                "movingTo": int(fields.get("movingTo", 0)),
                "direction": int(fields.get("movementDirection", 1)),
            }

        # Identify excluded subtrees (VR rig, UI Canvas, dynamic cars, crosslights, checkZones)
        car_root_ids = set()
        car_subtree_ids = set()
        crosslight_ids = set()
        checkzone_ids = set()
        skip_subtree_ids = set()

        def mark_subtree(nid, target_set):
            target_set.add(nid)
            for ch in nodes_by_id[nid].get("children", []):
                mark_subtree(ch["id"], target_set)

        for nid, n in nodes_by_id.items():
            name = n["name"]
            comps = n.get("components", [])
            if name in ("VrMain", "GvrMain", "UI", "Canvas", "Failed", "CardboardReticle", "GvrReticle"):
                mark_subtree(nid, skip_subtree_ids)
            if any(c.get("class") == "followPath2" for c in comps) and name != "Sphere":
                car_root_ids.add(nid)
                mark_subtree(nid, car_subtree_ids)
            if name == "Sphere" and any(c.get("class") == "followPath2" for c in comps):
                # Stray tiny debug sphere in Level05_1
                mark_subtree(nid, skip_subtree_ids)
            if n.get("tag") in ("group1", "group2"):
                mark_subtree(nid, crosslight_ids)
            if n.get("tag") == "checkStreet":
                mark_subtree(nid, checkzone_ids)

        # Extract Camera info
        cam_node = next((n for n in nodes_by_id.values() if n["name"] == "Main Camera"), None)
        vrmain_node = next((n for n in nodes_by_id.values() if n["name"] == "VrMain"), None)
        if cam_node:
            cam_wm = world_mats[cam_node["id"]]
            cam_pos = unity_pos_to_three(cam_wm[:3, 3])
            cam_rot = unity_quat_to_three(cam_node["world_rotation"])
            cam_comp = next((c for c in cam_node.get("components", []) if c.get("type") == "Camera"), {})
            cam_fov = float(cam_comp.get("field_of_view", 60.0))
        else:
            cam_pos, cam_rot, cam_fov = [0.0, 2.0, 10.0], [0.0, 0.0, 0.0, 1.0], 60.0

        # Player start & Player Path & CarInVicinity radius
        player_start = unity_pos_to_three(world_mats[vrmain_node["id"]][:3, 3]) if vrmain_node else cam_pos
        eye_height = round(cam_pos[1] - player_start[1], 4) if vrmain_node else 0.0
        player_path_node = next((n for n in nodes_by_id.values() if n["name"] == "Player Path"), None)
        player_target = unity_pos_to_three(world_mats[player_path_node["id"]][:3, 3]) if player_path_node else None
        player_radius = 3.0
        if vrmain_node:
            sc = next((c for c in vrmain_node.get("components", []) if c.get("type") == "SphereCollider"), None)
            if sc:
                player_radius = float(sc.get("radius", 3.0))

        # Lights
        lights = []
        for nid, n in nodes_by_id.items():
            if not n.get("active_in_hierarchy", True):
                continue
            lc = next((c for c in n.get("components", []) if c.get("type") == "Light"), None)
            if lc and lc.get("m_Enabled", 1):
                wm = world_mats[nid]
                # Unity directional light shines along +Z of its transform -> in Three.js -Z
                fwd_u = wm[:3, 2]
                fwd_t = np.array([fwd_u[0], fwd_u[1], -fwd_u[2]])
                fl = np.linalg.norm(fwd_t)
                if fl > 1e-6:
                    fwd_t /= fl
                col = lc.get("m_Color") or lc.get("color") or {"r": 1.0, "g": 0.96, "b": 0.88}
                lights.append({
                    "type": lc.get("m_Type", lc.get("light_type", 1)),
                    "color": [round(col.get("r", 1.0), 4), round(col.get("g", 1.0), 4), round(col.get("b", 1.0), 4)],
                    "intensity": round(float(lc.get("m_Intensity", lc.get("intensity", 1.0))), 3),
                    "dir": [round(float(x), 4) for x in fwd_t],
                })

        # Cloud spawner
        cs_node = next((n for n in nodes_by_id.values() if any(c.get("class") == "cloudSpawner" for c in n.get("components", []))), None)
        cloud_spawner = unity_pos_to_three(world_mats[cs_node["id"]][:3, 3]) if cs_node else None

        # Static instances grouped by (mesh, tuple(materials))
        static_groups = defaultdict(list)
        crosswalks = []
        cross_buttons = []
        cross_lights = []
        check_zones = []

        for nid, n in nodes_by_id.items():
            if nid in skip_subtree_ids or nid in car_subtree_ids:
                continue

            # CheckZones (Level 4) - include even if inactive in hierarchy
            if nid in checkzone_ids:
                bc = next((c for c in n.get("components", []) if c.get("type") == "BoxCollider"), None)
                check_zones.append({
                    "name": n["name"],
                    "matrix": unity_mat_to_three_col_major(world_mats[nid]),
                    "center": unity_pos_to_three(bc["center"]) if bc else [0, 0, 0],
                    "size": [round(float(x), 4) for x in bc["size"]] if bc else [10, 0.2, 10],
                })
                continue

            if not n.get("active_in_hierarchy", True):
                continue

            mf = next((c for c in n.get("components", []) if c.get("type") == "MeshFilter"), None)
            mr = next((c for c in n.get("components", []) if c.get("type") == "MeshRenderer"), None)
            mesh_rel = resolve_mesh_rel(mf.get("mesh"), meshes_meta) if mf else None
            mats = [m.get("material_key") or m.get("name") for m in mr.get("materials", [])] if mr else []

            # CrossLights (Level 3)
            if nid in crosslight_ids:
                if mesh_rel and mats:
                    grp = 1 if n.get("tag") == "group1" else 2
                    cross_lights.append({
                        "name": n["name"],
                        "group": grp,
                        "mesh": mesh_rel,
                        "materials": mats,
                        "matrix": unity_mat_to_three_col_major(world_mats[nid]),
                    })
                continue

            # Record crosswalk & crossButton colliders (and still render their meshes!)
            tag = n.get("tag")
            if tag == "crosswalk":
                bc = next((c for c in n.get("components", []) if c.get("type") == "BoxCollider"), None)
                crosswalks.append({
                    "name": n["name"],
                    "matrix": unity_mat_to_three_col_major(world_mats[nid]),
                    "center": unity_pos_to_three(bc["center"]) if bc else [0, 0, 0],
                    "size": [round(float(x), 4) for x in bc["size"]] if bc else [6.36, 0.71, 10.0],
                })
            elif tag == "crossButton":
                bc = next((c for c in n.get("components", []) if c.get("type") == "BoxCollider"), None)
                sc = next((c for c in n.get("components", []) if c.get("type") == "SphereCollider"), None)
                cross_buttons.append({
                    "name": n["name"],
                    "matrix": unity_mat_to_three_col_major(world_mats[nid]),
                    "shape": "sphere" if sc else "box",
                    "center": unity_pos_to_three((sc or bc)["center"]) if (sc or bc) else [0, 0, 0],
                    "size": [round(float(x), 4) for x in bc["size"]] if bc else [1, 1, 1],
                    "radius": round(float(sc["radius"]), 4) if sc else 0.5,
                })

            # Add visible mesh to static instanced batches
            if mesh_rel and mats and mr and mr.get("enabled", True):
                # Skip invisible 'transparent' debug planes
                if mats == ["transparent"]:
                    continue
                static_groups[(mesh_rel, tuple(mats))].append(unity_mat_to_three_col_major(world_mats[nid]))

        # Dynamic Cars
        cars = []
        for cid in sorted(car_root_ids):
            cnode = nodes_by_id[cid]
            if not cnode.get("active_in_hierarchy", True):
                continue
            fp = next((c for c in cnode.get("components", []) if c.get("class") == "followPath2"), None)
            if not fp:
                continue
            fields = fp.get("fields", {})
            my_path_ref = fields.get("MyPath") or {}
            path_data = extract_path(my_path_ref.get("go")) if isinstance(my_path_ref, dict) else None
            if not path_data or not path_data["points"]:
                continue

            # Parent world scale matrix (e.g. Vehicles (1) has [30, 1, 30])
            pid = parent_of[cid]
            p_wm = world_mats[pid] if pid is not None else np.eye(4)
            # Extract pure scale of parent (rotation of Map/Vehicles is identity)
            p_scale = np.array([
                np.linalg.norm(p_wm[:3, 0]),
                np.linalg.norm(p_wm[:3, 1]),
                np.linalg.norm(p_wm[:3, 2]),
            ])
            # Vehicle root local scale
            v_ls = np.array(cnode["local_scale"], dtype=np.float64)
            # Total vehicle-frame scale in world space (diagonal)
            v_scale_mat = np.diag([p_scale[0] * v_ls[0], p_scale[1] * v_ls[1], p_scale[2] * v_ls[2], 1.0])

            # Gather all mesh parts under this vehicle relative to the vehicle root
            parts = []
            audio_clip = None

            def gather_car_parts(nid, rel_mat):
                nonlocal audio_clip
                node = nodes_by_id[nid]
                if not node.get("active_in_hierarchy", True):
                    return
                au = next((c for c in node.get("components", []) if c.get("type") == "AudioSource"), None)
                if au and (au.get("m_audioClip") or au.get("audio_clip")):
                    clip = au.get("m_audioClip") or au.get("audio_clip")
                    if isinstance(clip, dict) and (clip.get("file") or clip.get("name")):
                        f = clip.get("file") or ""
                        audio_clip = {
                            "file": pathlib.Path(f).name if f else f"{clip['name']}.mp3",
                            "volume": round(float(au.get("m_Volume", 0.6)), 3),
                            "maxDist": round(float(au.get("MaxDistance", 100.0)), 1),
                        }
                mf = next((c for c in node.get("components", []) if c.get("type") == "MeshFilter"), None)
                mr = next((c for c in node.get("components", []) if c.get("type") == "MeshRenderer"), None)
                if mf and mr and mr.get("enabled", True):
                    mrel = resolve_mesh_rel(mf.get("mesh"), meshes_meta)
                    mmats = [m.get("material_key") or m.get("name") for m in mr.get("materials", [])]
                    if mrel and mmats:
                        parts.append({
                            "mesh": mrel,
                            "materials": mmats,
                            "matrix": unity_mat_to_three_col_major(rel_mat),
                        })
                for ch in node.get("children", []):
                    ch_lm = trs_mat4(ch["local_position"], ch["local_rotation"], ch["local_scale"])
                    gather_car_parts(ch["id"], rel_mat @ ch_lm)

            gather_car_parts(cid, v_scale_mat)

            # Compute approximate car half-extents in RH car-local space from part bounds
            all_corners = []
            for pt in parts:
                bmin, bmax = meshes_meta[pt["mesh"]]["bounds"]
                m_t = np.array(pt["matrix"], dtype=np.float64).reshape(4, 4).T
                for x in (bmin[0], bmax[0]):
                    for y in (bmin[1], bmax[1]):
                        for z in (bmin[2], bmax[2]):
                            all_corners.append((m_t @ np.array([x, y, z, 1.0]))[:3])
            if all_corners:
                arr = np.array(all_corners)
                cmin = arr.min(axis=0)
                cmax = arr.max(axis=0)
                box_center = [round(float(x), 3) for x in ((cmin + cmax) * 0.5)]
                box_half = [round(float(x), 3) for x in ((cmax - cmin) * 0.5)]
            else:
                box_center = [0.0, 1.0, 0.0]
                box_half = [1.5, 1.0, 3.0]

            cars.append({
                "name": cnode["name"],
                "speed": round(float(fields.get("Speed", 30.0)), 3),
                "path": path_data,
                "parts": parts,
                "boxCenter": box_center,
                "boxHalf": box_half,
                "audio": audio_clip,
            })

        # Determine skill & variant
        skill = 0
        variant = 0
        if scene_name.startswith("Level0"):
            parts_n = scene_name.split("_")
            skill = int(parts_n[0].replace("Level", ""))
            variant = int(parts_n[1])

        static_instances = [
            {"mesh": k[0], "materials": list(k[1]), "matrices": v}
            for k, v in static_groups.items()
        ]

        compiled = {
            "scene": scene_name,
            "buildIndex": build_idx,
            "skill": skill,
            "variant": variant,
            "camera": {
                "pos": cam_pos,
                "rot": cam_rot,
                "fov": cam_fov,
            },
            "player": {
                "start": player_start,
                "eyeHeight": eye_height,
                "target": player_target,
                "radius": player_radius,
            },
            "lights": lights,
            "cloudSpawner": cloud_spawner,
            "staticInstances": static_instances,
            "cars": cars,
            "crosswalks": crosswalks,
            "crossButtons": cross_buttons,
            "crossLights": cross_lights,
            "checkZones": check_zones,
        }

        out_fname = f"scene_{build_idx:02d}.json"
        (scenes_out / out_fname).write_text(json.dumps(compiled, separators=(",", ":")))
        index_list.append({
            "buildIndex": build_idx,
            "scene": scene_name,
            "skill": skill,
            "variant": variant,
            "file": out_fname,
        })

    (OUT_DIR / "scenes_index.json").write_text(json.dumps(index_list, separators=(",", ":")))
    total_sc = sum(f.stat().st_size for f in scenes_out.glob("*.json"))
    print(f"  Compiled {len(index_list)} scenes -> {total_sc/1024:.1f} KB total (avg {total_sc/1024/len(index_list):.1f} KB/scene)")


def main():
    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    meshes_meta = build_meshes()
    build_textures_and_materials()
    build_audio_and_fonts()
    build_clouds(meshes_meta)
    build_scenes(meshes_meta)
    total = sum(p.stat().st_size for p in OUT_DIR.rglob("*") if p.is_file())
    print(f"\nDONE! Total public/game-data size: {total/(1024*1024):.2f} MB")


if __name__ == "__main__":
    main()
