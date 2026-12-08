import { type ReactNode, useId } from "react";

// Three strengths of the colour set on the svg.
const soft = "fill-current/18";
const mid = "fill-current/42";
const solid = "fill-current";

function LineChart() {
  const clip = useId();
  return (
    <>
      <defs>
        <clipPath id={clip}>
          <rect x="6" y="0" width="48" height="40" />
        </clipPath>
      </defs>
      <polyline
        clipPath={`url(#${clip})`}
        points="6,30 10.36,29 14.73,30 19.09,28 23.45,29 27.82,31 32.18,31 36.55,29 40.91,27 45.27,28 49.64,27 54,26"
        className="fill-none stroke-current/42"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="butt"
      />
      <polyline
        clipPath={`url(#${clip})`}
        points="6,20 10.36,17 14.73,18 19.09,14 23.45,16 27.82,21 32.18,23 36.55,19 40.91,13 45.27,11 49.64,13 54,9"
        className="fill-none stroke-current"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="butt"
      />
    </>
  );
}

function AreaChart() {
  const clip = useId();
  return (
    <>
      <defs>
        <clipPath id={clip}>
          <rect x="6" y="0" width="48" height="40" />
        </clipPath>
      </defs>
      <path
        d="M6,20 L10.36,17 L14.73,18 L19.09,14 L23.45,16 L27.82,21 L32.18,23 L36.55,19 L40.91,13 L45.27,11 L49.64,13 L54,9 L54,34 L6,34 Z"
        className={soft}
      />
      <polyline
        clipPath={`url(#${clip})`}
        points="6,20 10.36,17 14.73,18 19.09,14 23.45,16 27.82,21 32.18,23 36.55,19 40.91,13 45.27,11 49.64,13 54,9"
        className="fill-none stroke-current"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="butt"
      />
    </>
  );
}

const illustrations: Record<string, ReactNode> = {
  VERTICAL_BAR: (
    <>
      <rect x="7" y="6" width="10" height="2" className={solid} />
      <rect x="7" y="8" width="10" height="26" className={soft} />
      <rect x="19" y="14" width="10" height="2" className={solid} />
      <rect x="19" y="16" width="10" height="18" className={soft} />
      <rect x="31" y="21" width="10" height="2" className={solid} />
      <rect x="31" y="23" width="10" height="11" className={soft} />
      <rect x="43" y="27" width="10" height="2" className={solid} />
      <rect x="43" y="29" width="10" height="5" className={soft} />
    </>
  ),
  HORIZONTAL_BAR: (
    <>
      <rect x="6" y="7" width="46" height="5" className={soft} />
      <rect x="52" y="7" width="2" height="5" className={solid} />
      <rect x="6" y="14" width="32" height="5" className={soft} />
      <rect x="38" y="14" width="2" height="5" className={solid} />
      <rect x="6" y="21" width="20" height="5" className={soft} />
      <rect x="26" y="21" width="2" height="5" className={solid} />
      <rect x="6" y="28" width="10" height="5" className={soft} />
      <rect x="16" y="28" width="2" height="5" className={solid} />
    </>
  ),
  LINE_TIME_SERIES: <LineChart />,
  AREA_TIME_SERIES: <AreaChart />,
  BAR_TIME_SERIES: (
    <>
      <rect x="7" y="24" width="6" height="2" className={solid} />
      <rect x="7" y="26" width="6" height="8" className={soft} />
      <rect x="15" y="18" width="6" height="2" className={solid} />
      <rect x="15" y="20" width="6" height="14" className={soft} />
      <rect x="23" y="22" width="6" height="2" className={solid} />
      <rect x="23" y="24" width="6" height="10" className={soft} />
      <rect x="31" y="10" width="6" height="2" className={solid} />
      <rect x="31" y="12" width="6" height="22" className={soft} />
      <rect x="39" y="6" width="6" height="2" className={solid} />
      <rect x="39" y="8" width="6" height="26" className={soft} />
      <rect x="47" y="16" width="6" height="2" className={solid} />
      <rect x="47" y="18" width="6" height="16" className={soft} />
    </>
  ),
  PIVOT_TABLE: (
    <>
      <rect x="6" y="8" width="14" height="3" className={mid} />
      <rect x="44" y="8" width="10" height="3" className={mid} />
      <rect x="6" y="14" width="48" height="2" className={solid} />
      <rect x="6" y="19" width="24" height="3" className={soft} />
      <rect x="46" y="19" width="8" height="3" className={soft} />
      <rect x="6" y="29" width="18" height="3" className={soft} />
      <rect x="42" y="29" width="12" height="3" className={soft} />
      <rect x="6" y="25" width="48" height="1" className={soft} />
    </>
  ),
  PIE: (
    <>
      <path
        d="M31 6.04A14 14 0 0 1 43.53 16.4L37.61 17.53A8 8 0 0 0 31 12.06Z"
        className={solid}
      />
      <path
        d="M43.9 18.37A14 14 0 0 1 29.24 33.98L30 28A8 8 0 0 0 37.98 19.49Z"
        className={mid}
      />
      <path
        d="M27.26 33.73A14 14 0 0 1 29 6.04L29 12.06A8 8 0 0 0 28.01 27.75Z"
        className={soft}
      />
    </>
  ),
  NUMBER: (
    <>
      <text
        textAnchor="end"
        x="36"
        y="27"
        className="fill-current font-sans font-bold"
        fontSize="19"
        letterSpacing="-0.01em"
      >
        68
      </text>
      <path d="M39 23L43 18L47 23Z" className={mid} />
    </>
  ),
  HISTOGRAM: (
    <>
      <path
        d="M6 34V31H12V26H18V19H24V10H30V6H36V14H42V24H48V29H54V34Z"
        className={soft}
      />
      <path
        d="M6 31.75H12.75V26.75H18.75V19.75H24.75V10.75H30.75V6.75H35.25V14.75H41.25V24.75H47.25V29.75H54"
        className="fill-none stroke-current"
        strokeWidth="1.5"
        strokeLinejoin="miter"
        strokeLinecap="butt"
      />
    </>
  ),
  MARKDOWN: (
    <text
      textAnchor="middle"
      x="30"
      y="27"
      className="fill-current font-sans font-bold"
      fontSize="19"
      letterSpacing="-0.01em"
    >
      .md
    </text>
  ),
};

/** Chart type sketches, 60 by 40; `sm` is exactly half. Other scales blur the lines. */
export function WidgetTypeIllustration({
  type,
  size = "base",
}: {
  type: string;
  size?: "base" | "sm";
}) {
  return (
    <svg
      viewBox="0 0 60 40"
      width={size === "sm" ? 30 : 60}
      height={size === "sm" ? 20 : 40}
      aria-hidden
      className="block shrink-0 text-[hsl(var(--chart-1))]"
    >
      {illustrations[type] ?? illustrations.LINE_TIME_SERIES}
    </svg>
  );
}
