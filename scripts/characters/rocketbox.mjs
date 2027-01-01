// Builds the optional Microsoft Rocketbox guests (MIT, see licenses/Microsoft-Rocketbox-MIT.txt) into
// js/models/rocketbox/. Sources are downloaded from a pinned commit and checked against design/characters/rocketbox.json.
// Usage: node scripts/characters/rocketbox.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { skeleton, sampler, retarget, addAnimation } from './retarget.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(join(repo, 'package.json'));
const { NodeIO } = require('@gltf-transform/core');
const { prune, dedup, weld } = require('@gltf-transform/functions');
const { EXTTextureWebP } = require('@gltf-transform/extensions');
const B = require(join(repo, 'js', 'vendor', 'babylon.js'));
const sharp = require('sharp');
const io = new NodeIO().registerExtensions([EXTTextureWebP]);

const manifestPath = join(repo, 'design', 'characters', 'rocketbox.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const cache = join(tmpdir(), 'rocketbox-build');
const output = join(repo, 'js', 'models', 'rocketbox');
await mkdir(cache, { recursive: true });
await mkdir(output, { recursive: true });

async function download(url, file, key) {
    if (!existsSync(file)) {
        const response = await fetch(url);
        assert.ok(response.ok, `${url}: HTTP ${response.status}`);
        await writeFile(file, Buffer.from(await response.arrayBuffer()));
    }
    const hash = createHash('sha256').update(await readFile(file)).digest('hex');
    if (manifest.sha256[key]) assert.equal(hash, manifest.sha256[key], `${key}: source hash changed`);
    else manifest.sha256[key] = hash;
    return file;
}

assert.equal(process.platform, 'win32', 'The pinned FBX2glTF release used here is the Windows build.');
const converter = await download(manifest.converter, join(cache, 'FBX2glTF.exe'), 'FBX2glTF-windows-x64.exe');

/** Uncompressed 24/32-bit TGA (all Rocketbox colour maps are). */
function readTga(bytes) {
    assert.equal(bytes[2], 2, 'Only uncompressed true-colour TGA is supported');
    const width = bytes.readUInt16LE(12), height = bytes.readUInt16LE(14), channels = bytes[16] / 8;
    const topDown = (bytes[17] & 0x20) !== 0, start = 18 + bytes[0];
    const data = Buffer.alloc(width * height * channels);
    for (let y = 0; y < height; y++) {
        const row = topDown ? y : height - 1 - y;
        for (let x = 0; x < width; x++) {
            const from = start + (y * width + x) * channels, to = (row * width + x) * channels;
            data[to] = bytes[from + 2];
            data[to + 1] = bytes[from + 1];
            data[to + 2] = bytes[from];
            if (channels === 4) data[to + 3] = bytes[from + 3];
        }
    }
    return { data, width, height, channels };
}

const bipedNames = new Map([['Bip01 Pelvis', 'pelvis'], ['Bip01 Spine', 'spine_01'], ['Bip01 Spine1', 'spine_02'],
    ['Bip01 Spine2', 'spine_03'], ['Bip01 Neck', 'neck_01'], ['Bip01 Head', 'head']]);
for (const [biped, side] of [['L', 'l'], ['R', 'r']]) {
    for (const [from, to] of [['Clavicle', 'clavicle'], ['UpperArm', 'upperarm'], ['Forearm', 'lowerarm'], ['Hand', 'hand'],
        ['Thigh', 'thigh'], ['Calf', 'calf'], ['Foot', 'foot'], ['Toe0', 'ball']]) bipedNames.set(`Bip01 ${biped} ${from}`, `${to}_${side}`);
    ['thumb', 'index', 'middle', 'ring', 'pinky'].forEach((digit, n) => {
        ['', '1', '2'].forEach((part, i) => bipedNames.set(`Bip01 ${biped} Finger${n}${part}`, `${digit}_0${i + 1}_${side}`));
    });
}

/** The converted mesh is stored Z-up and only the bind matrices turn it upright; bake that into the vertices. */
function bakeBindPose(doc) {
    const skin = doc.getRoot().listSkins()[0];
    const ibms = skin.getInverseBindMatrices();
    const matrices = skin.listJoints().map((joint, i) => B.Matrix.FromArray(Array.from(ibms.getArray().slice(i * 16, i * 16 + 16))));
    const bake = matrices[0].multiply(B.Matrix.FromArray(skin.listJoints()[0].getWorldMatrix()));
    for (let i = 1; i < matrices.length; i++) {
        const other = matrices[i].multiply(B.Matrix.FromArray(skin.listJoints()[i].getWorldMatrix()));
        for (let k = 0; k < 16; k++) assert.ok(Math.abs(other.m[k] - bake.m[k]) < 1e-3, 'Skeleton is not in its bind pose');
    }
    const inverse = B.Matrix.Invert(bake);
    ibms.setArray(new Float32Array(matrices.flatMap(matrix => Array.from(inverse.multiply(matrix).m))));
    const seen = new Set();
    for (const mesh of doc.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
        for (const [semantic, transform] of [['POSITION', B.Vector3.TransformCoordinates], ['NORMAL', B.Vector3.TransformNormal]]) {
            const accessor = primitive.getAttribute(semantic);
            if (!accessor || seen.has(accessor)) continue;
            seen.add(accessor);
            for (let v = 0; v < accessor.getCount(); v++) {
                const p = transform(B.Vector3.FromArray(accessor.getElement(v, [])), bake);
                accessor.setElement(v, (semantic === 'NORMAL' ? p.normalize() : p).asArray());
            }
        }
        for (const semantic of ['COLOR_0', 'TEXCOORD_1']) primitive.setAttribute(semantic, null);
    }
    for (const node of doc.getRoot().listNodes()) {
        if (node.getMesh()) node.setTranslation([0, 0, 0]).setRotation([0, 0, 0, 1]).setScale([1, 1, 1]);
    }
}

function meshHeight(doc) {
    let min = Infinity, max = -Infinity;
    for (const mesh of doc.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
        const positions = primitive.getAttribute('POSITION');
        min = Math.min(min, positions.getMin([])[1]);
        max = Math.max(max, positions.getMax([])[1]);
    }
    return { min, max };
}

/** Same scale/floor convention as build.mjs, so hand contacts transfer between the two rigs. */
function placement(doc, height) {
    let min = Infinity, max = -Infinity;
    for (const node of doc.getRoot().listNodes()) {
        if (!node.getMesh()) continue;
        const matrix = node.getSkin() ? B.Matrix.Identity() : B.Matrix.FromArray(node.getWorldMatrix());
        for (const primitive of node.getMesh().listPrimitives()) {
            const positions = primitive.getAttribute('POSITION');
            for (let i = 0; i < positions.getCount(); i++) {
                const p = B.Vector3.TransformCoordinates(B.Vector3.FromArray(positions.getElement(i, [])), matrix);
                min = Math.min(min, p.y); max = Math.max(max, p.y);
            }
        }
    }
    return { scale: height / (max - min), floor: -min * height / (max - min) };
}

/** build.mjs's modular bone names, which the choreography and club code expect. */
function modularNames(doc, sk) {
    const names = new Map([['pelvis', 'Body'], ['spine_01', 'Abdomen'], ['spine_02', 'Torso'],
        ['spine_03', 'Chest'], ['neck_01', 'Neck'], ['head', 'Head']]);
    for (const [side, suffix] of [['l', 'L'], ['r', 'R']]) {
        for (const [a, b] of [['clavicle', 'Shoulder'], ['upperarm', 'UpperArm'], ['lowerarm', 'LowerArm'],
            ['hand', 'Wrist'], ['thigh', 'UpperLeg'], ['calf', 'LowerLeg'], ['foot', 'Foot'], ['ball', 'PT']]) names.set(`${a}_${side}`, `${b}.${suffix}`);
        for (const digit of ['Index', 'Middle', 'Ring', 'Pinky', 'Thumb']) {
            if (digit !== 'Thumb') {
                const first = sk.named.get(`${digit.toLowerCase()}_01_${side}`);
                sk.named.get(`hand_${side}`).addChild(doc.createNode(`${digit}1.${suffix}`)
                    .setTranslation(B.Vector3.FromArray(first.getTranslation()).scale(0.23).asArray()));
            }
            for (let part = 1; part <= 3; part++) names.set(`${digit.toLowerCase()}_0${part}_${side}`, `${digit}${digit === 'Thumb' ? part : part + 1}.${suffix}`);
        }
    }
    for (const [a, b] of names) sk.named.get(a).setName(b);
}

const sources = {};
for (const id of ['f1', 'm6']) sources[id] = await io.read(join(repo, 'js', 'models', 'avatars', `club-crowd-${id}.glb`));
const danceClips = sources.f1.getRoot().listAnimations().map(a => a.getName())
    .filter(n => n === 'Dance_Loop' || n.startsWith('Groove_') && n !== 'Groove_Still');

for (const person of manifest.people) {
    const base = `https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/${manifest.commit}/Assets/Avatars/Adults/${person.avatar}`;
    const fbx = await download(`${base}/Export/${person.avatar}.fbx`, join(cache, `${person.avatar}.fbx`), `${person.avatar}.fbx`);
    execFileSync(converter, ['-b', '-i', fbx, '-o', join(cache, person.avatar)], { stdio: 'ignore' });
    const doc = await io.read(join(cache, `${person.avatar}.glb`));
    for (const animation of doc.getRoot().listAnimations()) animation.dispose();
    for (const node of doc.getRoot().listNodes()) {
        const name = bipedNames.get(node.getName());
        if (name) node.setName(name);
    }
    bakeBindPose(doc);

    for (const texture of doc.getRoot().listTextures()) texture.dispose();
    const webp = doc.createExtension(EXTTextureWebP).setRequired(true);
    assert.ok(webp);
    const materials = doc.getRoot().listMaterials();
    assert.ok(materials.length === 2 || materials.length === 3, `${person.avatar}: expected body, head and optional opacity materials`);
    for (const material of materials) {
        const part = material.getName().split('_').pop();
        const name = `${person.prefix}_${part}_color`;
        const tga = await download(`${base}/Textures/${name}.tga`, join(cache, `${name}.tga`), `${name}.tga`);
        const image = readTga(await readFile(tga));
        const size = part === 'opacity' ? 512 : 1024;
        const bytes = await sharp(image.data, { raw: { width: image.width, height: image.height, channels: image.channels } })
            .resize(size, size).webp({ quality: 88, alphaQuality: 100 }).toBuffer();
        const texture = doc.createTexture(name).setImage(bytes).setMimeType('image/webp');
        material.setName(`${person.id}_${part}`).setBaseColorFactor([1, 1, 1, 1]).setBaseColorTexture(texture)
            .setNormalTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null).setEmissiveTexture(null)
            .setMetallicFactor(0).setRoughnessFactor(0.83).setEmissiveFactor([0, 0, 0])
            .setAlphaMode(part === 'opacity' ? 'MASK' : 'OPAQUE').setAlphaCutoff(0.45).setDoubleSided(part === 'opacity');
    }

    const target = skeleton(doc);
    for (const node of target.order) {
        const local = target.local.get(node);
        node.setTranslation(local.p.asArray()).setRotation(local.q.asArray()).setScale(local.s.asArray());
    }
    const { min, max } = meshHeight(doc);
    const height = Math.round((max - min) * 100) / 100;
    assert.ok(height > 1.5 && height < 2.1, `${person.avatar}: unexpected height ${height}`);
    const clips = [...danceClips.map(name => ['f1', name]), ['m6', 'Idle_Loop'], ['m6', 'Idle_Talking_Loop']];
    for (const [from, name] of clips) {
        const animation = sources[from].getRoot().listAnimations().find(a => a.getName() === name);
        assert.ok(animation, `Missing ${from}/${name}`);
        const dance = name === 'Dance_Loop' || name.startsWith('Groove_');
        const result = retarget(skeleton(sources[from]), target, sampler(animation), {
            fingers: !dance,
            shoulderHands: !dance,
            sourcePlacement: placement(sources[from], from === 'm6' ? 1.84 : 1.66),
            targetPlacement: placement(doc, height)
        });
        assert.ok(result.metrics.maxAnkleError < 0.005, `${person.id}/${name}: ankle reach ${result.metrics.maxAnkleError}`);
        assert.ok(result.metrics.maxHandError < 0.025, `${person.id}/${name}: hand reach ${result.metrics.maxHandError}`);
        addAnimation(doc, target, result);
    }
    modularNames(doc, target);
    await doc.transform(dedup(), weld(), prune({ keepAttributes: true, keepLeaves: true }));
    const bytes = await io.writeBinary(doc);
    await writeFile(join(output, `${person.id}.glb`), bytes);
    console.log(`${person.id} (${person.avatar}): ${bytes.byteLength} bytes, height ${height} m, ${clips.length} clips`);
}

await writeFile(manifestPath, `${JSON.stringify(manifest, null, 4)}\n`);
