// Build NPC-only variants from the licensed MakeHuman cast. Run from the repository root.
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { prune } from '@gltf-transform/functions';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const io = new NodeIO();
const catalog = JSON.parse((await readFile('js/characterCatalog.js', 'utf8')).split(' = ')[1].trim().slice(0, -1));
const ids = Object.values(catalog.npcs).slice(0, 14);
const dir = await mkdtemp(join(tmpdir(), 'club-sculpt-'));
const out = 'js/models/dancers';
await mkdir(out, { recursive: true });
for (const id of ids) {
    const person = catalog.people[id], doc = await io.read(person.url);
    const meshes = doc.getRoot().listMeshes().flatMap(mesh => mesh.listPrimitives()).map(p => ({
        hair: p.getMaterial().getName().endsWith('_hair'),
        points: Array.from(p.getAttribute('POSITION').getArray()),
        normals: Array.from(p.getAttribute('NORMAL').getArray()),
        uv: Array.from(p.getAttribute('TEXCOORD_0').getArray()),
        faces: Array.from(p.getIndices().getArray())
    }));
    await writeFile(join(dir, id + '.json'), JSON.stringify({ ...person, meshes }));
}
execFileSync('blender', ['-t', '3', '-b', '--factory-startup', '--python-exit-code', '1',
    '-P', 'scripts/characters/sculpt.py', '--', dir, ...ids], { stdio: 'inherit' });
for (const id of ids) {
    const doc = await io.read(catalog.people[id].url);
    const result = JSON.parse(await readFile(join(dir, id + '.sculpt'), 'utf8'));
    doc.getRoot().listMeshes().flatMap(m => m.listPrimitives()).forEach((p, index) => {
        const { points, normals, colors } = result[index];
        assert.equal(points.length, p.getAttribute('POSITION').getCount() * 3);
        assert.ok([...points, ...normals].every(Number.isFinite));
        p.getAttribute('POSITION').setArray(Float32Array.from(points));
        p.getAttribute('NORMAL').setArray(Float32Array.from(normals));
        p.setAttribute('COLOR_0', doc.createAccessor('Baked occlusion').setType('VEC3')
            .setArray(Uint8Array.from(colors)).setNormalized(true).setBuffer(p.getIndices().getBuffer()));
        p.getMaterial().setRoughnessFactor(index ? .77 : .71);
    });
    const face = result[0].features;
    const skin = doc.getRoot().listSkins()[0];
    const head = skin.listJoints().findIndex(j => j.getName() === 'Head');
    assert.ok(head >= 0);
    const count = face.positions.length / 3;
    const joints = new Uint8Array(count * 4), weights = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) { joints[4*i] = head; weights[4*i] = 1; }
    const attr = (type, data) => doc.createAccessor().setType(type).setArray(data).setBuffer(doc.getRoot().listBuffers()[0]);
    const detail = doc.createPrimitive()
        .setAttribute('POSITION', attr('VEC3', Float32Array.from(face.positions)))
        .setAttribute('NORMAL', attr('VEC3', Float32Array.from(face.normals)))
        .setAttribute('COLOR_0', attr('VEC3', Float32Array.from(face.colors)))
        .setAttribute('JOINTS_0', attr('VEC4', joints))
        .setAttribute('WEIGHTS_0', attr('VEC4', weights))
        .setIndices(attr('SCALAR', Uint16Array.from(face.indices)))
        .setMaterial(doc.createMaterial(id + '_features').setDoubleSided(true).setMetallicFactor(0).setRoughnessFactor(.62));
    // Only the face deforms. Keep the brows and corneas on the rigid head joint.
    const body = doc.getRoot().listMeshes()[0];
    const primitive = body.listPrimitives()[0];
    primitive.addTarget(doc.createPrimitiveTarget('Greeting').setAttribute('POSITION', attr('VEC3', Float32Array.from(result[0].smile))));
    body.setWeights([0]);
    doc.getRoot().setExtras({ expression: { style: 'dancer', targets: { Greeting: 0 } } });
    const fitting = doc.createNode(id + '_features').setMesh(doc.createMesh('Eye detail').addPrimitive(detail)).setSkin(skin);
    doc.getRoot().listScenes()[0].addChild(fitting);
    // These are never player bodies. Keep the whole dance repertoire, without unrelated poses.
    for (const clip of doc.getRoot().listAnimations()) {
        if (!/^(Dance_Loop|Groove_)/.test(clip.getName())) {
            clip.listChannels().forEach(c => c.dispose());
            clip.listSamplers().forEach(s => s.dispose());
            clip.dispose();
        }
    }
    await doc.transform(prune({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.BUFFER], keepAttributes: true }));
    await io.write(join(out, id + '.glb'), doc);
}
