/**
 * VOIDRUSH — how long the graphics card spends on a frame.
 *
 * Uses the browser's timer queries where they exist. Results arrive a few
 * frames late and are polled, so measuring never makes the page wait. Where
 * they do not exist `supported` is false and the caller has to go by the time
 * between frames, which also counts throttled tabs and capped displays.
 */

/** The parts of EXT_disjoint_timer_query_webgl2 used here. */
interface TimerExtension {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
}

export class GpuTimer {
  private readonly gl: WebGL2RenderingContext;
  private extension: TimerExtension | null;
  private pending: WebGLQuery | null = null;
  private measuring = false;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.extension = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExtension | null;
  }

  get supported(): boolean {
    return this.extension !== null;
  }

  /** Starts timing, unless an earlier result is still on its way. */
  begin(): void {
    if (!this.extension || this.pending) return;
    this.pending = this.gl.createQuery();
    if (!this.pending) return;
    this.gl.beginQuery(this.extension.TIME_ELAPSED_EXT, this.pending);
    this.measuring = true;
  }

  end(): void {
    if (!this.extension || !this.measuring) return;
    this.gl.endQuery(this.extension.TIME_ELAPSED_EXT);
    this.measuring = false;
  }

  /** The latest frame's cost in milliseconds, once; null when none is ready. */
  poll(): number | null {
    const { gl, extension, pending } = this;
    if (!extension || !pending || this.measuring) return null;
    if (!gl.getQueryParameter(pending, gl.QUERY_RESULT_AVAILABLE)) return null;
    const valid = !gl.getParameter(extension.GPU_DISJOINT_EXT);
    const nanoseconds = gl.getQueryParameter(pending, gl.QUERY_RESULT) as number;
    gl.deleteQuery(pending);
    this.pending = null;
    return valid ? nanoseconds / 1e6 : null;
  }

  /** Queries die with the context, so start over after one is restored. */
  reset(): void {
    this.pending = null;
    this.measuring = false;
    this.extension = this.gl.getExtension(
      'EXT_disjoint_timer_query_webgl2',
    ) as TimerExtension | null;
  }
}
