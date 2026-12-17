import { identityOfAgent } from "./agentMarks";

type Mode = "light" | "dark";
/** Background, disc centre, disc edge. */
type Colors = [string, string, string];

/** Disc and glow centres on the 256 box. */
const FACES: Array<{
  light: Colors;
  dark: Colors;
  disc: [number, number];
  glow: [number, number];
}> = [
  {
    light: ["#a9d2ff", "#6e8ff5", "#2448d8"],
    dark: ["#87acd4", "#5673ce", "#1936b7"],
    disc: [167, 128],
    glow: [197, 128],
  },
  {
    light: ["#ffd23c", "#ff8038", "#ee3a28"],
    dark: ["#d3ab17", "#d5641f", "#c82214"],
    disc: [128, 82],
    glow: [128, 2],
  },
  {
    light: ["#ff5fa8", "#8f6bf0", "#4a2fc8"],
    dark: ["#d54689", "#7553ca", "#3b1eaa"],
    disc: [102, 154],
    glow: [82, 174],
  },
  {
    light: ["#9fe3cf", "#6fbe36", "#0e6b5e"],
    dark: ["#7ebaa9", "#569c1c", "#02574c"],
    disc: [172, 113],
    glow: [234, 91],
  },
  {
    light: ["#fff0d0", "#e55c48", "#d9483b"],
    dark: ["#d2c4a8", "#bf4534", "#b63329"],
    disc: [103, 94],
    glow: [73, 50],
  },
  {
    light: ["#ff7a2a", "#5b3fd6", "#1b1b1f"],
    dark: ["#d55f0c", "#492db5", "#141417"],
    disc: [83, 128],
    glow: [39, 128],
  },
  {
    light: ["#ffe03c", "#2fb0a0", "#0e7a78"],
    dark: ["#d3b713", "#119082", "#006361"],
    disc: [156, 148],
    glow: [186, 172],
  },
  {
    light: ["#ffc3e0", "#e868cc", "#bd2a92"],
    dark: ["#d39eb8", "#c14fa9", "#9e1578"],
    disc: [94, 111],
    glow: [50, 81],
  },
  {
    light: ["#d9e021", "#5b7cf5", "#2448d8"],
    dark: ["#b1b715", "#4763cf", "#1936b7"],
    disc: [128, 168],
    glow: [128, 208],
  },
  {
    light: ["#a9d2ff", "#f97a22", "#dc4409"],
    dark: ["#87acd4", "#d05f00", "#b43504"],
    disc: [90, 136],
    glow: [30, 196],
  },
  {
    light: ["#fdc862", "#a0527a", "#6b2a5a"],
    dark: ["#d2a245", "#843f63", "#581e49"],
    disc: [154, 90],
    glow: [178, 60],
  },
  {
    light: ["#c8b6ff", "#3aa858", "#126b38"],
    dark: ["#a493d4", "#238a43", "#00572a"],
    disc: [106, 158],
    glow: [76, 194],
  },
];

/** One pixel of the 20px avatar on the 256 box. */
const cell = (cells: number) => (cells * 64) / 5;

const RAD = Math.PI / 180;
const clamp = (value: number) => Math.max(-0.8, Math.min(0.8, value));

/** Where the two eyes sit on a ball whose face points at the disc: narrower near the rim, leaning along the curve. */
export function agentEyeMatrices([discX, discY]: [number, number]) {
  const pitch = Math.asin(clamp((128 - discY) / 128));
  const yaw = Math.asin(clamp((discX - 128) / 128 / Math.cos(pitch)));
  const chi = pitch + 6 * RAD;
  return [-1, 1].map((side) => {
    const psi = yaw + side * 17 * RAD;
    return [
      Math.cos(psi),
      0,
      Math.sin(psi) * Math.sin(chi),
      Math.cos(chi),
      cell(10 + 10 * Math.sin(psi) * Math.cos(chi)),
      cell(10 - 10 * Math.sin(chi)),
    ]
      .map((value) => +value.toFixed(3))
      .join(" ");
  });
}

export const AGENT_EYE = { rx: cell(1.3), ry: cell(1.8) };

/** Two white oval eyes. */
function eyes(disc: [number, number]) {
  return agentEyeMatrices(disc)
    .map(
      (matrix) =>
        `<ellipse rx="${AGENT_EYE.rx}" ry="${AGENT_EYE.ry}" fill="#fff" transform="matrix(${matrix})"/>`,
    )
    .join("");
}

const built = new Map<string, string>();

function faceSrc(index: number, mode: Mode) {
  const key = index + mode;
  const hit = built.get(key);
  if (hit) return hit;
  const face = FACES[index];
  const [base, centre, edge] = face[mode];
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><defs>` +
    `<radialGradient id="d" gradientUnits="userSpaceOnUse" cx="${face.glow[0]}" cy="${face.glow[1]}" r="128.8"><stop offset="0" stop-color="${centre}"/><stop offset="0.8" stop-color="${edge}"/><stop offset="1" stop-color="${edge}"/></radialGradient>` +
    `<filter id="b" filterUnits="userSpaceOnUse" x="-128" y="-128" width="512" height="512"><feGaussianBlur stdDeviation="20"/></filter>` +
    `<filter id="f" filterUnits="userSpaceOnUse" x="0" y="0" width="256" height="256" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="2" seed="${21 + index}" result="noise"/><feColorMatrix in="noise" type="matrix" values="1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  0 0 0 0 1" result="grain"/><feComposite in="SourceGraphic" in2="grain" operator="arithmetic" k1="0" k2="1" k3="0.22" k4="-0.11"/></filter>` +
    `<clipPath id="c"><circle cx="128" cy="128" r="128"/></clipPath></defs>` +
    `<g clip-path="url(#c)"><g filter="url(#f)"><rect width="256" height="256" fill="${base}"/><circle cx="${face.disc[0]}" cy="${face.disc[1]}" r="112" fill="url(#d)" filter="url(#b)"/></g>${eyes(face.disc)}</g></svg>`;
  const src = "data:image/svg+xml," + encodeURIComponent(svg);
  built.set(key, src);
  return src;
}

const faceIndex = (name: string) => {
  const identity = identityOfAgent(name);
  return (identity.mark * 8 + identity.color) % FACES.length;
};

/** The face an agent name picks, with its place in the set. */
export function agentFace(name: string) {
  const index = faceIndex(name);
  return { index, ...FACES[index] };
}

/** A stable face per agent name, drawn in place so no image address carries the name; dimmed colours in dark mode. */
export function agentAvatarSrc(name: string, mode: Mode) {
  return faceSrc(faceIndex(name), mode);
}
