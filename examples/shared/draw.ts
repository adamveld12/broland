/**
 * The smallest renderer that shows the kit's models: WebGL 2, flat shading,
 * one texture for the instrument panel. It reads a GLB of plain-colour,
 * unindexed meshes, one level below the `Aircraft` node, as the kit has them.
 */

export type Vec3 = readonly [number, number, number];

/** One primitive of a node. */
export interface Batch {
  name: string;
  pivot: Vec3;
  triangles: number;
  /** Linear red, green, blue and opacity. */
  colour: readonly number[];
  glass: boolean;
  /** Corners of the box about its vertices, in the model at rest. */
  min: Vec3;
  max: Vec3;
  vertices: WebGLBuffer;
  uvs: WebGLBuffer | null;
  count: number;
}

/** A linear function of a point for each of clip x, y, z and w: `[a, b, c, d]` is `ax + by + cz + d`. */
export type Projection = readonly (readonly number[])[];

const VERTEX = `#version 300 es
uniform mat4 view, model;
in vec3 position;
in vec2 uv;
out vec3 world;
out vec2 at;
void main() {
  vec4 p = model * vec4(position, 1.0);
  world = p.xyz;
  at = uv;
  gl_Position = view * p;
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec4 colour;
uniform vec3 light;
uniform int mode;
uniform sampler2D panel;
in vec3 world;
in vec2 at;
out vec4 result;
void main() {
  if (mode == 2) { result = texture(panel, at); return; }
  vec3 rgb = pow(colour.rgb, vec3(1.0 / 2.2));
  if (mode == 0) {
    vec3 normal = normalize(cross(dFdx(world), dFdy(world)));
    float lit = max(0.0, dot(normal, light));
    rgb = rgb * (0.66 + 0.43 * lit) + 0.16 * pow(lit, 22.0);
  }
  result = vec4(rgb * colour.a, colour.a);
}`;

/** Column-major, from the rows. */
const matrix = (rows: Projection): Float32Array => new Float32Array([0, 1, 2, 3].flatMap((c) => rows.map((row) => row[c])));
export const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** How a node is turned, in radians, and how far up it is, in metres. */
export interface Turn { x: number; y: number; z: number; lift?: number }

/** A node's place: its translation, then turned about Y, X and Z in that order. */
export function place(pivot: Vec3, { x, y, z, lift = 0 }: Turn = { x: 0, y: 0, z: 0 }): Float32Array {
  const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
  return new Float32Array([
    c * e + d * f * b, a * f, c * f * b - d * e, 0,
    d * e * b - c * f, a * e, d * f + c * e * b, 0,
    a * d, -b, a * c, 0,
    pivot[0], pivot[1] + lift, pivot[2], 1,
  ]);
}

export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The directions of a camera that looks at the model from outside. */
export interface Orbit { right: Vec3; up: Vec3; back: Vec3 }

export function orbiting(azimuth: number, elevation: number): Orbit {
  const s = Math.sin(azimuth), c = Math.cos(azimuth), rise = Math.sin(elevation), level = Math.cos(elevation);
  return { right: [c, 0, -s], up: [-s * rise, level, -c * rise], back: [s * level, rise, c * level] };
}

/** A camera far off, without perspective: `x` and `y` are clip units a metre, and `focus` is seen at `at`. */
export const flat = ({ right, up, back }: Orbit, focus: Vec3, x: number, y: number, at: readonly [number, number] = [0, 0]): Projection => [
  [...right.map((v) => v * x), at[0] - x * dot(right, focus)],
  [...up.map((v) => v * y), at[1] - y * dot(up, focus)],
  [...back.map((v) => -v / 200), 0],
  [0, 0, 0, 1],
];

/** The direction to the lamp of the studio, which goes with the camera. */
export const studio = ({ right, up, back }: Orbit): Vec3 =>
  [0, 1, 2].map((i) => -0.42 * right[i] + 0.78 * up[i] + 0.46 * back[i]) as unknown as Vec3;

export function renderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2")!;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "WebGL program");
  gl.useProgram(program);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const uniforms = { view: uniform("view"), model: uniform("model"), colour: uniform("colour"), light: uniform("light"), mode: uniform("mode") };
  const position = gl.getAttribLocation(program, "position");
  const uv = gl.getAttribLocation(program, "uv");
  gl.enableVertexAttribArray(position);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const buffer = (data: Float32Array): WebGLBuffer => {
    const node = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, node);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return node;
  };

  const square = buffer(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0]));

  return {
    async load(url: string): Promise<Batch[]> {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${url}: ${response.status}`);
      const file = await response.arrayBuffer();
      // A 12 byte header, then a JSON chunk and a binary chunk, each behind its length and type.
      const length = new DataView(file).getUint32(12, true);
      const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 20, length)));
      const floats = (index: number): Float32Array => {
        const accessor = gltf.accessors[index];
        const view = gltf.bufferViews[accessor.bufferView];
        const size = accessor.type === "VEC3" ? 3 : 2;
        return new Float32Array(file, 28 + length + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0), size * accessor.count);
      };
      return gltf.nodes.flatMap((node: { name: string; mesh?: number; translation?: Vec3 }) => {
        if (node.mesh === undefined) return [];
        const pivot = node.translation ?? [0, 0, 0];
        return gltf.meshes[node.mesh].primitives.map((primitive: { material: number; attributes: Record<string, number> }): Batch => {
          const material = gltf.materials[primitive.material];
          const points = floats(primitive.attributes.POSITION);
          const min: [number, number, number] = [Infinity, Infinity, Infinity];
          const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
          for (let i = 0; i < points.length; i++) {
            min[i % 3] = Math.min(min[i % 3], points[i] + pivot[i % 3]);
            max[i % 3] = Math.max(max[i % 3], points[i] + pivot[i % 3]);
          }
          return {
            name: node.name,
            pivot,
            triangles: points.length / 9,
            colour: material.pbrMetallicRoughness.baseColorFactor ?? [1, 1, 1, 1],
            glass: material.alphaMode === "BLEND",
            min,
            max,
            vertices: buffer(points),
            uvs: node.name === "InstrumentPanel" ? buffer(floats(primitive.attributes.TEXCOORD_0)) : null,
            count: points.length / 3,
          };
        });
      });
    },

    /** Starts a frame. `light` points to the lamp of the studio, in the model's axes. */
    begin(rows: Projection, light: Vec3): void {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.depthMask(true);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(uniforms.view, false, matrix(rows));
      gl.uniform3fv(uniforms.light, light);
    },

    /** A rectangle behind everything, given by the matrix that takes the unit square to clip space. */
    backdrop(model: Float32Array, colour: readonly number[], view: Projection): void {
      gl.disable(gl.DEPTH_TEST);
      gl.uniformMatrix4fv(uniforms.view, false, IDENTITY);
      gl.uniformMatrix4fv(uniforms.model, false, model);
      gl.uniform4fv(uniforms.colour, colour);
      gl.uniform1i(uniforms.mode, 1);
      gl.disableVertexAttribArray(uv);
      gl.bindBuffer(gl.ARRAY_BUFFER, square);
      gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.uniformMatrix4fv(uniforms.view, false, matrix(view));
    },

    /** Glass is drawn after all else, so that it tints what is behind it. A lit part takes no shade. */
    draw(batch: Batch, model: Float32Array, colour: readonly number[], lit: boolean): void {
      gl.enable(gl.DEPTH_TEST);
      if (batch.glass) gl.enable(gl.BLEND);
      else gl.disable(gl.BLEND);
      gl.depthMask(!batch.glass);
      gl.uniformMatrix4fv(uniforms.model, false, model);
      gl.uniform4fv(uniforms.colour, colour);
      gl.uniform1i(uniforms.mode, batch.uvs ? 2 : lit ? 1 : 0);
      if (batch.uvs) {
        gl.enableVertexAttribArray(uv);
        gl.bindBuffer(gl.ARRAY_BUFFER, batch.uvs);
        gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 0, 0);
      } else gl.disableVertexAttribArray(uv);
      gl.bindBuffer(gl.ARRAY_BUFFER, batch.vertices);
      gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, batch.count);
    },

    /** The gauges, as painted on a canvas. */
    panel(source: HTMLCanvasElement): void {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    },
  };
}
