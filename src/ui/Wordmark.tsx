/**
 * The VOIDRUSH logo, drawn as shapes so it looks the same on every device
 * without shipping a font. The O is one of the tunnel's light hoops.
 */

/** Each letter's outline on a 100-unit-high grid, and where it starts. */
const LETTERS: ReadonlyArray<readonly [x: number, path: string]> = [
  [0, 'M0 0H27L48 64L69 0H96L62 100H34Z'],
  [216, 'M0 0H24V100H0Z'],
  [256, 'M0 0H58L88 30V70L58 100H0ZM24 22V78H48L64 62V38L48 22Z'],
  [360, 'M0 0H62L86 22V46L70 62L90 100H62L45 67H24V100H0ZM24 21V47H54L62 40V28L54 21Z'],
  [464, 'M0 0H24V68L34 78H54L64 68V0H88V76L64 100H24L0 76Z'],
  [566, 'M20 0H82V22H30L24 28V34L30 40H64L84 58V80L64 100H2V78H54L60 72V66L54 60H20L0 42V20Z'],
  [666, 'M0 0H24V39H64V0H88V100H64V61H24V100H0Z'],
];

const HOOP_RADIUS = 40;
const HOOP_SEGMENTS = 8;
const SEGMENT = (2 * Math.PI * HOOP_RADIUS) / HOOP_SEGMENTS;
const SEAM = 2.5;

export function Wordmark(): JSX.Element {
  return (
    <svg className="wordmark" viewBox="0 0 754 100" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="wordmark-steel" x1="0" y1="0" x2="0" y2="100" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.55" stopColor="#eef3f8" />
          <stop offset="1" stopColor="#a9b8c9" />
        </linearGradient>
      </defs>
      <g fill="url(#wordmark-steel)" fillRule="evenodd">
        {LETTERS.map(([x, path]) => (
          <path key={x} d={path} transform={`translate(${x} 0)`} />
        ))}
      </g>
      <circle
        className="wordmark__hoop"
        cx="150"
        cy="50"
        r={HOOP_RADIUS}
        fill="none"
        strokeWidth="20"
        strokeDasharray={`${SEGMENT - SEAM} ${SEAM}`}
        strokeDashoffset={(SEGMENT - SEAM) / 2}
      />
    </svg>
  );
}
