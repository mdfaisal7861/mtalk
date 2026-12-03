import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

/**
 * Export the avatar as a binary glTF: T-pose mesh hierarchy, mouth morph
 * targets and every baked animation clip. Returns an ArrayBuffer.
 */
export async function exportGLB(avatar) {
  const { root } = avatar;
  const saved = { p: root.position.clone(), r: root.rotation.y };
  root.position.set(0, 0, 0);
  root.rotation.y = 0;
  const clips = avatar.bakeClips(30);
  root.updateMatrixWorld(true);
  try {
    return await new GLTFExporter().parseAsync(root, { binary: true, animations: clips, onlyVisible: false });
  } finally {
    root.position.copy(saved.p);
    root.rotation.y = saved.r;
  }
}

export function download(buffer, filename) {
  const url = URL.createObjectURL(new Blob([buffer], { type: 'model/gltf-binary' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
