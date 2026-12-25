/**
 * The TURBINE RUSH logo, drawn as shapes so it looks the same on every device
 * without shipping a font. The emblem is the game's fan: three hazard-yellow
 * blades turning inside one of the tunnel's light hoops. It is also the app
 * icon, so its geometry is shared with scripts/generate-icons.ts.
 */

import { BLADE, BLADE_ANGLES, HOOP, HUB, hoopDashes } from './emblem';

/** Each letter's outline on a 100-unit-high grid, and where it starts. */
type Letters = ReadonlyArray<readonly [x: number, path: string]>;

const R =
  'M0 0H62L86 22V46L70 62L90 100H62L45 67H24V100H0ZM24 21V47H54L62 40V28L54 21Z';
const U = 'M0 0H24V68L34 78H54L64 68V0H88V76L64 100H24L0 76Z';

const TURBINE: Letters = [
  [0, 'M0 0H80V22H52V100H28V22H0Z'],
  [94, U],
  [198, R],
  [302, 'M0 0H64L84 19V37L74 49L88 62V80L68 100H0ZM24 21V40H54L61 34V27L54 21ZM24 60V79H57L64 73V66L57 60Z'],
  [406, 'M0 0H24V100H0Z'],
  [446, 'M0 0H27L64 59V0H88V100H61L24 41V100H0Z'],
  [550, 'M0 0H76V22H24V39H68V61H24V78H76V100H0Z'],
];

const RUSH: Letters = [
  [0, R],
  [104, U],
  [206, 'M20 0H82V22H30L24 28V34L30 40H64L84 58V80L64 100H2V78H54L60 72V66L54 60H20L0 42V20Z'],
  [306, 'M0 0H24V39H64V0H88V100H64V61H24V100H0Z'],
];

/** Hazard stripes that finish the short second line flush with the first. */
const STRIPES = [414, 460, 506, 552];

/** The emblem is drawn on a 512 grid and scaled to span both lines. */
const EMBLEM_SCALE = 216 / (HOOP.OUTER * 2);

function line(letters: Letters): JSX.Element[] {
  return letters.map(([x, path]) => <path key={x} d={path} transform={`translate(${x} 0)`} />);
}

export function Wordmark(): JSX.Element {
  const { array, offset } = hoopDashes();
  return (
    <svg className="wordmark" viewBox="0 0 866 216" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="wordmark-steel" x1="0" y1="0" x2="0" y2="100" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.55" stopColor="#eef3f8" />
          <stop offset="1" stopColor="#a9b8c9" />
        </linearGradient>
      </defs>
      <g transform={`translate(108 108) scale(${EMBLEM_SCALE})`}>
        <circle r={HOOP.RADIUS} fill="#05101f" />
        <circle
          className="wordmark__hoop"
          r={HOOP.RADIUS}
          fill="none"
          strokeWidth={HOOP.WIDTH}
          strokeDasharray={array}
          strokeDashoffset={offset}
        />
        <g className="wordmark__fan" fill="#ffc21a">
          {BLADE_ANGLES.map((angle) => (
            <path key={angle} d={BLADE} transform={`rotate(${angle})`} />
          ))}
          <circle r={HUB.OUTER} />
          <circle r={HUB.INNER} fill="#05101f" />
        </g>
      </g>
      <g transform="translate(240 0)" fill="url(#wordmark-steel)" fillRule="evenodd">
        {line(TURBINE)}
      </g>
      <g transform="translate(240 116)" fill="url(#wordmark-steel)" fillRule="evenodd">
        {line(RUSH)}
      </g>
      <g transform="translate(240 116)" fill="#ffc21a">
        {STRIPES.map((x) => (
          <path key={x} d={`M${x + 48} 0H${x + 74}L${x + 26} 100H${x}Z`} />
        ))}
      </g>
    </svg>
  );
}
