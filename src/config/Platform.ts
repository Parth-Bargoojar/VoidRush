/**
 * Which version of the game this build is.
 *
 * `npm run build` makes the website. `npm run build:crazygames` makes the one
 * uploaded to CrazyGames, which runs inside their page: they provide
 * fullscreen and forbid a second button for it, installing makes no sense, and
 * the page address belongs to them.
 */
export const CRAZYGAMES: boolean =
  typeof __CRAZYGAMES__ !== 'undefined' && __CRAZYGAMES__;

/** The pause key to show. In their fullscreen, Escape leaves fullscreen. */
export const PAUSE_KEY = CRAZYGAMES ? 'P' : 'Esc';
