/**
 * The TURBINE RUSH logo, drawn as shapes so it looks the same on every device
 * without shipping a font. The emblem is the game's fan: three hazard-yellow
 * blades turning inside one of the tunnel's light hoops. It is also the app
 * icon, so its geometry is shared with scripts/generate-icons.ts.
 */

import { BLADE, BLADE_ANGLES, HOOP, HUB, hoopDashes } from './emblem';
import { RUSH, TURBINE, type Letters } from './lettering';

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
