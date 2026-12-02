import * as THREE from 'three';
import { grassTexture } from './signs';

const SKY = 0xbcd3e6;

export class World {
  readonly scene = new THREE.Scene();
  readonly sun: THREE.DirectionalLight;
  private ground: THREE.Mesh;

  constructor() {
    const s = this.scene;
    s.background = new THREE.Color(SKY);
    s.fog = new THREE.Fog(SKY, 70, 300);
    s.add(new THREE.HemisphereLight(0xeaf3ff, 0x55623a, 1.6));
    this.sun = new THREE.DirectionalLight(0xfff4e0, 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -70;
    c.right = c.top = 70;
    c.near = 1;
    c.far = 300;
    this.sun.shadow.bias = -0.0005;
    s.add(this.sun, this.sun.target);

    const tex = grassTexture();
    tex.repeat.set(150, 150);
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1200, 1200), new THREE.MeshLambertMaterial({ map: tex }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.03;
    this.ground.receiveShadow = true;
    s.add(this.ground);

    // Sky dome with a simple gradient
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(1000, 24, 12),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: { top: { value: new THREE.Color(0x5d8fcf) }, bottom: { value: new THREE.Color(SKY) } },
        vertexShader: 'varying float h; void main(){ h = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying float h; void main(){ gl_FragColor = vec4(mix(bottom, top, smoothstep(0.0, 0.45, h)), 1.0); }',
      }),
    );
    dome.renderOrder = -1;
    this.dome = dome;
    s.add(dome);
  }
  private dome: THREE.Mesh;

  /** Keep the ground, sky and shadow camera centred on the player. */
  follow(p: THREE.Vector3) {
    const snap = 8;
    this.ground.position.x = Math.round(p.x / snap) * snap;
    this.ground.position.z = Math.round(p.z / snap) * snap;
    this.dome.position.set(p.x, 0, p.z);
    this.sun.target.position.copy(p);
    this.sun.position.set(p.x + 60, 110, p.z + 40);
  }
}
