// World layout (metres). Bearings are degrees clockwise from north (-z).
export const LANE_W = 3.5;
export const MEDIAN_HALF = 1;
export const ROAD_HALF = MEDIAN_HALF + LANE_W * 2;
/** Lateral offset of lane centres from an arm's centreline. 0 = left lane, 1 = right lane. */
export const LANE_LAT = [MEDIAN_HALF + LANE_W * 1.5, MEDIAN_HALF + LANE_W * 0.5];
export const ISLAND_R = 16;
export const RING_EDGE_R = 23;
/** Ring lane radii. 0 = outer (left) lane, 1 = inner (right) lane. */
export const RING_LANE_R = [21.25, 17.75];
export const RING_DIVIDER_R = 19.5;
export const GIVEWAY_ALONG = 24;
/** Travelled angle at which entry paths join the ring, per lane. */
export const ENTRY_JOIN = [35, 42];
/** Exit paths leave the ring this many degrees before the exit arm's bearing. */
export const EXIT_START_BEFORE = 25;
export const EXIT_END_ALONG = 45;
export const ARM_LEN = 160;
export const SEP = 330;
export const FIRST_ENTRY_LEN = 450;
export const START_D = 230;
/** Distance of the direction sign before the give-way line. */
export const SIGN_D = 115;

// Grading thresholds
export const SIGNAL_DEADLINE_D = 40;
export const SOLID_LINE_D = 25;
export const MIRROR_WINDOW = 8;
export const LANE_MIRROR_WINDOW = 6;
export const EXIT_MIRROR_WINDOW = 10;
export const MIN_EXIT_SIGNAL_TIME = 1.2;
export const MAX_ENTRY_SPEED = 9;
export const MAX_RING_SPEED = 12.5;

export const MPH = 2.23694;
export const SPEED_STEP_MPH = 5;
export const MAX_SPEED_MPH = 40;
export const MAX_AI = 26;
/** Chance a spawned vehicle is a lorry or bus, and the cap on how many at once. */
export const LONG_CHANCE = 0.2;
export const MAX_LONG = 4;
/** Raised island sits inside a flat overrun apron that trailers can run over. */
export const APRON_W = 1.6;
