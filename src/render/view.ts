/**
 * Drawing only what's in view, for crowds kept in instanced meshes: the visible ones are packed into the
 * first slots each update, and only those slots are sent to the GPU.
 */
import * as THREE from 'three';

/** The camera's view, a little widened: the crowds are packed at most 30 times a second, and it may turn in between. */
export class View {
  readonly at = new THREE.Vector3();
  private readonly frustum = new THREE.Frustum();
  private readonly m = new THREE.Matrix4();

  set(camera: THREE.PerspectiveCamera): this {
    camera.updateMatrixWorld();
    this.at.setFromMatrixPosition(camera.matrixWorld);
    this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    return this;
  }

  dist(x: number, y: number, z: number): number {
    return Math.hypot(x - this.at.x, y - this.at.y, z - this.at.z);
  }

  /** Whether a ball of radius r at (x, y, z), `d` from the camera, may be on screen. */
  sees(x: number, y: number, z: number, r: number, d = this.dist(x, y, z)): boolean {
    const reach = -(r + 3 + d * 0.12);
    for (const p of this.frustum.planes) if (p.normal.x * x + p.normal.y * y + p.normal.z * z + p.constant < reach) return false;
    return true;
  }
}

/** Show the first n instances, and upload just those. */
export function showFirst(im: THREE.InstancedMesh, n: number): void {
  im.count = n;
  im.visible = n > 0;
  if (!n) return;
  for (const a of [im.instanceMatrix, im.instanceColor]) {
    if (!a) continue;
    a.clearUpdateRanges();
    a.addUpdateRange(0, n * a.itemSize);
    a.needsUpdate = true;
  }
}
