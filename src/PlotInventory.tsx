/**
 * PlotInventory.tsx — single-file interactive plot inventory map.
 * Only dependency: React 18+.  Usage:   <PlotInventory />   (fills its parent; pass height="600px" to fix it)
 *
 * Included: SVG map with wheel / drag / pinch zoom + pan, plot search, status filter (doubles as legend),
 * hover tooltip, details drawer (info, status change with remarks, history), five statuses with
 * transition rules + optimistic concurrency, compass and amenity legend.
 *
 * Data: 194 plots traced from the layout image (normalized 0–1 geometry, placeholder numbers 1–194,
 * random demo statuses). Backend: replace the `createMockApi` functions with fetch() calls (see comments).
 */
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import DxfParser from "dxf-parser";
import {
  Upload, Search, Plus, Minus, RotateCcw, X, MapPin,
  ShoppingBag, Theater, Cctv, FerrisWheel, Building2, Trophy, Tent, Dumbbell, Gamepad2, Lightbulb,
  Footprints, Trees, Landmark, Volleyball, PartyPopper, PawPrint, CloudRain, Armchair, Recycle, Waves, Flower2,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

/** Ink taste: one icon pack (Lucide regular), one wrapper, stroke 1.8 everywhere. */
function Icon({ i: I }: { i: LucideIcon }) {
  return <I size={16} strokeWidth={1.8} aria-hidden />;
}

/** Project amenities master list (name + Lucide icon). Drives the amenities panel and map-feature icons. */
export const AMENITIES: { name: string; Icon: LucideIcon; keys: string[] }[] = [
  { name: "Bakery", Icon: ShoppingBag, keys: ["bakery"] },
  { name: "Amphitheatre", Icon: Theater, keys: ["amphitheatre", "amphitheater", "theater", "theatre"] },
  { name: "CCTV Camera Security", Icon: Cctv, keys: ["cctv", "camera", "security"] },
  { name: "Children's Play Area", Icon: FerrisWheel, keys: ["play", "playground", "kids", "children"] },
  { name: "Club House", Icon: Building2, keys: ["club", "clubhouse"] },
  { name: "Cricket Pitch", Icon: Trophy, keys: ["cricket"] },
  { name: "Gazebo", Icon: Tent, keys: ["gazebo"] },
  { name: "Gymnasium", Icon: Dumbbell, keys: ["gym"] },
  { name: "Indoor Games", Icon: Gamepad2, keys: ["indoor"] },
  { name: "Internal Street Lights", Icon: Lightbulb, keys: ["streetlight", "street light", "light"] },
  { name: "Jogging Track", Icon: Footprints, keys: ["jogging", "jog", "track"] },
  { name: "Landscape Garden", Icon: Trees, keys: ["landscape", "garden", "park", "trees", "tree"] },
  { name: "Multipurpose Hall", Icon: Landmark, keys: ["multipurpose", "hall"] },
  { name: "Outdoor Games", Icon: Volleyball, keys: ["outdoor", "volleyball", "sports"] },
  { name: "Party Lawn", Icon: PartyPopper, keys: ["party", "lawn"] },
  { name: "Pet Park", Icon: PawPrint, keys: ["pet"] },
  { name: "Rain Water Harvesting", Icon: CloudRain, keys: ["rain", "harvesting"] },
  { name: "Senior Citizen Sitout", Icon: Armchair, keys: ["senior", "sitout", "sit-out"] },
  { name: "Sewage Treatment Plant", Icon: Recycle, keys: ["sewage", "stp", "treatment"] },
  { name: "Swimming Pool", Icon: Waves, keys: ["pool", "swimming"] },
  { name: "Yoga/Meditation Area", Icon: Flower2, keys: ["yoga", "meditation"] },
];

function amenityFor(text: string) {
  const t = text.toLowerCase();
  return AMENITIES.find((a) => a.keys.some((k) => t.includes(k)));
}

/* ───────────────────────────── types & rules ───────────────────────────── */

export type PlotStatus = "FREE" | "BOOKED" | "SOLD" | "UPCOMING" | "BLOCKED";
type NormPoint = [number, number];

export interface Plot {
  id: number;
  plotNumber: string;
  blockName: string | null;
  areaSqft: number | null;
  facing: string | null;
  ratePerSqft: number | null;
  totalPrice: number | null;
  status: PlotStatus;
  rowVersion: number;
  geometry: NormPoint[]; // open ring, 0–1
}

export interface HistoryEntry {
  id: number;
  plotId: number;
  oldStatus: PlotStatus | null;
  newStatus: PlotStatus;
  remarks: string | null;
  changedBy: string;
  changedAt: string;
}

const STATUS_ORDER: PlotStatus[] = ["FREE", "BOOKED", "SOLD", "UPCOMING", "BLOCKED"];

/** Labels and colours live here — change them in one place. */
export const STATUS_META: Record<PlotStatus, { label: string; color: string; text: string }> = {
  FREE: { label: "Available", color: "#7ccf45", text: "#14300c" },
  BOOKED: { label: "Booked", color: "#4a90e2", text: "#ffffff" },
  SOLD: { label: "Sold", color: "#d9453d", text: "#ffffff" },
  UPCOMING: { label: "Upcoming", color: "#f2b01e", text: "#14300c" },
  BLOCKED: { label: "Blocked / on hold", color: "#8a929c", text: "#ffffff" },
};

/** FREE → BOOKED → SOLD, BOOKED → FREE, FREE ↔ BLOCKED, BOOKED → BLOCKED, UPCOMING → FREE. The backend must enforce the same. */
const ALLOWED: Record<PlotStatus, PlotStatus[]> = {
  FREE: ["BOOKED", "BLOCKED"],
  BOOKED: ["SOLD", "FREE", "BLOCKED"],
  SOLD: [],
  UPCOMING: ["FREE", "BLOCKED"],
  BLOCKED: ["FREE"],
};

/* ───────────────────────────── seed data ───────────────────────────── */

// [id, status, geometry]
const SEED: [number, PlotStatus, NormPoint[]][] = [
  [1, "FREE", [[0.1655,0.1196],[0.1704,0.1514],[0.2173,0.1465],[0.2144,0.1216]]],
  [2, "FREE", [[0.2256,0.1299],[0.228,0.1597],[0.2607,0.1592],[0.2598,0.1313]]],
  [3, "SOLD", [[0.2646,0.1323],[0.2642,0.165],[0.2935,0.1655],[0.292,0.1343]]],
  [4, "FREE", [[0.3032,0.1362],[0.3037,0.1631],[0.333,0.1631],[0.3325,0.1396]]],
  [5, "SOLD", [[0.3364,0.1396],[0.3374,0.1631],[0.3691,0.1636],[0.3677,0.1406]]],
  [6, "FREE", [[0.2173,0.1528],[0.1704,0.1548],[0.1704,0.1719],[0.2158,0.1709]]],
  [7, "FREE", [[0.2275,0.1655],[0.2305,0.1904],[0.2607,0.1899],[0.2603,0.1646]]],
  [8, "SOLD", [[0.2183,0.1738],[0.1719,0.1763],[0.1748,0.1948],[0.2188,0.1924]]],
  [9, "FREE", [[0.2651,0.1685],[0.2637,0.1978],[0.2925,0.1982],[0.2939,0.1704]]],
  [10, "FREE", [[0.3037,0.1665],[0.3032,0.1953],[0.332,0.1963],[0.333,0.1675]]],
  [11, "FREE", [[0.3691,0.1675],[0.3374,0.1665],[0.3364,0.1958],[0.3667,0.1963]]],
  [12, "FREE", [[0.2197,0.1968],[0.1743,0.1982],[0.1758,0.2168],[0.2207,0.2144]]],
  [13, "FREE", [[0.2319,0.1953],[0.2319,0.2236],[0.2583,0.2256],[0.2593,0.1963]]],
  [14, "UPCOMING", [[0.2646,0.2017],[0.2642,0.231],[0.2915,0.2314],[0.2935,0.2026]]],
  [15, "FREE", [[0.3022,0.2007],[0.3027,0.2275],[0.3325,0.2271],[0.332,0.1992]]],
  [16, "FREE", [[0.3374,0.1992],[0.3364,0.228],[0.3643,0.229],[0.3677,0.2007]]],
  [17, "SOLD", [[0.2217,0.2202],[0.1768,0.2212],[0.1782,0.2378],[0.2212,0.2378]]],
  [18, "BLOCKED", [[0.2236,0.2432],[0.1821,0.2441],[0.1802,0.2598],[0.2236,0.2627]]],
  [19, "SOLD", [[0.2334,0.229],[0.2349,0.2563],[0.2583,0.2588],[0.2593,0.23]]],
  [20, "FREE", [[0.2627,0.2358],[0.2632,0.2588],[0.292,0.2603],[0.2915,0.2349]]],
  [21, "BLOCKED", [[0.3037,0.231],[0.3018,0.2612],[0.3315,0.2651],[0.3325,0.2324]]],
  [22, "FREE", [[0.3369,0.2314],[0.3364,0.2656],[0.3682,0.2681],[0.3662,0.2334]]],
  [23, "UPCOMING", [[0.377,0.2334],[0.3804,0.2676],[0.4189,0.269],[0.4194,0.2397]]],
  [24, "FREE", [[0.1846,0.2666],[0.1846,0.2881],[0.2241,0.2866],[0.2241,0.2661]]],
  [25, "FREE", [[0.4233,0.2397],[0.4224,0.27],[0.4517,0.2705],[0.457,0.2451]]],
  [26, "FREE", [[0.4575,0.2446],[0.4575,0.2705],[0.4937,0.2695],[0.4937,0.2505]]],
  [27, "FREE", [[0.4966,0.2456],[0.4971,0.2705],[0.5459,0.2705],[0.5444,0.2578]]],
  [28, "UPCOMING", [[0.1846,0.2915],[0.1895,0.3174],[0.2231,0.3135],[0.2227,0.2915]]],
  [29, "FREE", [[0.2358,0.2681],[0.2329,0.3105],[0.2578,0.3115],[0.2588,0.2705]]],
  [30, "SOLD", [[0.2632,0.27],[0.2622,0.3149],[0.291,0.3159],[0.292,0.2729]]],
  [31, "SOLD", [[0.3027,0.2734],[0.3013,0.3149],[0.3315,0.3154],[0.333,0.2764]]],
  [32, "FREE", [[0.3369,0.2764],[0.3345,0.3149],[0.3687,0.3154],[0.3701,0.2803]]],
  [33, "SOLD", [[0.4048,0.2798],[0.4058,0.3096],[0.4351,0.3086],[0.4346,0.2798]]],
  [34, "FREE", [[0.4385,0.2793],[0.438,0.3086],[0.4673,0.3091],[0.4683,0.2808]]],
  [35, "FREE", [[0.4707,0.2803],[0.4717,0.3101],[0.4985,0.3101],[0.5,0.3042],[0.5029,0.3101],[0.5083,0.2798]]],
  [36, "FREE", [[0.5088,0.2798],[0.5093,0.3008],[0.5479,0.311],[0.5454,0.2803]]],
  [37, "SOLD", [[0.3838,0.2793],[0.3804,0.3398],[0.3999,0.3423],[0.4019,0.2812]]],
  [38, "FREE", [[0.4043,0.3135],[0.4053,0.3418],[0.4346,0.3423],[0.4346,0.313]]],
  [39, "FREE", [[0.438,0.313],[0.4375,0.3418],[0.4653,0.3428],[0.4668,0.3135]]],
  [40, "SOLD", [[0.4668,0.313],[0.4707,0.3428],[0.4834,0.3428],[0.4868,0.3354],[0.4995,0.3311],[0.4985,0.3125]]],
  [41, "SOLD", [[0.5029,0.3105],[0.5044,0.333],[0.5483,0.3228],[0.5474,0.311],[0.5098,0.3013]]],
  [42, "FREE", [[0.2222,0.3188],[0.1895,0.3179],[0.1909,0.3447],[0.2207,0.3447]]],
  [43, "UPCOMING", [[0.2329,0.3149],[0.231,0.3457],[0.2578,0.3467],[0.2588,0.3154]]],
  [44, "SOLD", [[0.2617,0.3193],[0.2622,0.3467],[0.292,0.3467],[0.2915,0.3188]]],
  [45, "FREE", [[0.3018,0.3188],[0.3018,0.3491],[0.3311,0.3486],[0.332,0.3198]]],
  [46, "SOLD", [[0.3687,0.3193],[0.3354,0.3188],[0.3345,0.3477],[0.3657,0.3491]]],
  [47, "SOLD", [[0.1929,0.3477],[0.1938,0.377],[0.2188,0.3804],[0.2207,0.3486]]],
  [48, "UPCOMING", [[0.2319,0.3501],[0.2295,0.3794],[0.2568,0.3799],[0.2588,0.3521]]],
  [49, "SOLD", [[0.2622,0.3506],[0.2622,0.3794],[0.2905,0.3799],[0.292,0.3521]]],
  [50, "FREE", [[0.3018,0.3496],[0.3013,0.3789],[0.3301,0.3804],[0.3315,0.3525]]],
  [51, "BLOCKED", [[0.3345,0.3525],[0.3354,0.3804],[0.3667,0.3804],[0.3657,0.3516]]],
  [52, "FREE", [[0.3799,0.3516],[0.3774,0.4053],[0.4043,0.4072],[0.4058,0.3525]]],
  [53, "FREE", [[0.4087,0.3521],[0.4087,0.3779],[0.4424,0.377],[0.4414,0.3521]]],
  [54, "UPCOMING", [[0.4453,0.3525],[0.4463,0.3701],[0.4956,0.3696],[0.4868,0.3521]]],
  [55, "FREE", [[0.23,0.3833],[0.2275,0.4102],[0.2563,0.4126],[0.2573,0.3838]]],
  [56, "SOLD", [[0.2612,0.3843],[0.2617,0.4126],[0.2905,0.4121],[0.291,0.3838]]],
  [57, "FREE", [[0.3022,0.3833],[0.3013,0.4121],[0.3301,0.4131],[0.3311,0.3838]]],
  [58, "SOLD", [[0.335,0.3833],[0.3354,0.4131],[0.3657,0.4126],[0.3657,0.3843]]],
  [59, "UPCOMING", [[0.4082,0.3823],[0.4087,0.4072],[0.4414,0.4067],[0.4414,0.3813]]],
  [60, "SOLD", [[0.4458,0.3735],[0.4438,0.4062],[0.4702,0.4072],[0.4717,0.3745]]],
  [61, "UPCOMING", [[0.4756,0.3735],[0.4731,0.4062],[0.5005,0.4062],[0.5005,0.3784],[0.4961,0.3735]]],
  [62, "FREE", [[0.2285,0.4146],[0.2261,0.4434],[0.2563,0.4443],[0.2568,0.416]]],
  [63, "SOLD", [[0.2603,0.4175],[0.2612,0.4448],[0.2905,0.4438],[0.2905,0.417]]],
  [64, "SOLD", [[0.3013,0.4165],[0.3003,0.4434],[0.3301,0.4468],[0.3311,0.417]]],
  [65, "SOLD", [[0.335,0.4165],[0.3345,0.4443],[0.3638,0.4473],[0.3657,0.4175]]],
  [66, "SOLD", [[0.3779,0.4165],[0.376,0.4434],[0.4048,0.4443],[0.4062,0.417]]],
  [67, "UPCOMING", [[0.4409,0.417],[0.4092,0.4165],[0.4087,0.4438],[0.4399,0.4448]]],
  [68, "BOOKED", [[0.4521,0.417],[0.4507,0.4507],[0.4727,0.4521],[0.4736,0.4175]]],
  [69, "SOLD", [[0.4775,0.417],[0.4771,0.4507],[0.5054,0.4517],[0.501,0.4185]]],
  [70, "SOLD", [[0.2266,0.4478],[0.2246,0.4766],[0.2559,0.478],[0.2568,0.4487]]],
  [71, "FREE", [[0.2612,0.4478],[0.2612,0.4775],[0.2896,0.4775],[0.2905,0.4487]]],
  [72, "SOLD", [[0.3301,0.4473],[0.3013,0.4482],[0.3008,0.478],[0.3311,0.4766]]],
  [73, "SOLD", [[0.3354,0.4478],[0.334,0.4766],[0.3628,0.478],[0.3638,0.4478]]],
  [74, "BOOKED", [[0.3755,0.4487],[0.3765,0.4761],[0.4053,0.4746],[0.4048,0.4478]]],
  [75, "UPCOMING", [[0.4087,0.4487],[0.4092,0.4761],[0.4409,0.4751],[0.4399,0.4478]]],
  [76, "FREE", [[0.4502,0.4565],[0.4517,0.4775],[0.4834,0.4775],[0.4834,0.4556]]],
  [77, "FREE", [[0.4863,0.4565],[0.4868,0.4839],[0.5229,0.4839],[0.5098,0.4556]]],
  [78, "SOLD", [[0.2246,0.4805],[0.2246,0.5059],[0.2568,0.5059],[0.2559,0.48]]],
  [79, "FREE", [[0.2603,0.481],[0.2603,0.5063],[0.2896,0.5059],[0.2891,0.4805]]],
  [80, "SOLD", [[0.3003,0.481],[0.3003,0.5068],[0.3306,0.5059],[0.3301,0.481]]],
  [81, "FREE", [[0.334,0.4819],[0.333,0.5068],[0.3628,0.5063],[0.3623,0.481]]],
  [82, "FREE", [[0.375,0.48],[0.374,0.5068],[0.4058,0.5063],[0.4048,0.479]]],
  [83, "FREE", [[0.4082,0.4795],[0.4092,0.5073],[0.4404,0.5063],[0.4399,0.479]]],
  [84, "UPCOMING", [[0.4834,0.481],[0.4512,0.481],[0.4507,0.5068],[0.4839,0.5078]]],
  [85, "FREE", [[0.4868,0.4873],[0.4873,0.5112],[0.5234,0.5103],[0.5225,0.4878]]],
  [86, "FREE", [[0.5332,0.4839],[0.5327,0.5112],[0.5732,0.5103],[0.5732,0.4956]]],
  [87, "FREE", [[0.2119,0.5171],[0.2168,0.5459],[0.2598,0.5449],[0.2578,0.5156]]],
  [88, "UPCOMING", [[0.2622,0.5161],[0.2612,0.5454],[0.2876,0.5459],[0.2876,0.5171]]],
  [89, "FREE", [[0.2974,0.5166],[0.2974,0.5439],[0.3291,0.5449],[0.3281,0.5161]]],
  [90, "FREE", [[0.3325,0.5171],[0.333,0.5439],[0.3618,0.5415],[0.3618,0.5161]]],
  [91, "SOLD", [[0.3745,0.5073],[0.375,0.5332],[0.4053,0.5327],[0.4053,0.5103]]],
  [92, "UPCOMING", [[0.4082,0.5107],[0.4092,0.5337],[0.439,0.5327],[0.439,0.5098]]],
  [93, "UPCOMING", [[0.4521,0.5083],[0.4502,0.5317],[0.4839,0.5332],[0.4834,0.5083]]],
  [94, "UPCOMING", [[0.4863,0.5146],[0.4873,0.5337],[0.5229,0.5337],[0.522,0.5137]]],
  [95, "FREE", [[0.5317,0.5171],[0.5337,0.5347],[0.5713,0.5332],[0.5713,0.5142]]],
  [96, "FREE", [[0.5776,0.4961],[0.5757,0.5171],[0.6177,0.5264],[0.6235,0.5078]]],
  [97, "FREE", [[0.6338,0.5127],[0.6255,0.5298],[0.6606,0.5479],[0.6714,0.5225]]],
  [98, "UPCOMING", [[0.3735,0.5449],[0.375,0.5693],[0.4053,0.5684],[0.4043,0.5444]]],
  [99, "BLOCKED", [[0.4087,0.5449],[0.4092,0.5693],[0.4404,0.5693],[0.4414,0.5449]]],
  [100, "FREE", [[0.4517,0.5483],[0.4512,0.5669],[0.4868,0.5664],[0.4868,0.5459]]],
  [101, "FREE", [[0.4873,0.5454],[0.4878,0.5674],[0.5215,0.5674],[0.522,0.5459]]],
  [102, "FREE", [[0.5317,0.5464],[0.5327,0.5679],[0.5674,0.5669],[0.5664,0.5459]]],
  [103, "FREE", [[0.5752,0.5205],[0.5757,0.5381],[0.6025,0.5586],[0.6143,0.5327]]],
  [104, "SOLD", [[0.6255,0.5303],[0.6152,0.5552],[0.6533,0.5669],[0.6606,0.5483]]],
  [105, "SOLD", [[0.2158,0.5508],[0.2173,0.5649],[0.2129,0.5664],[0.2188,0.5737],[0.251,0.5742],[0.2505,0.5498]]],
  [106, "FREE", [[0.2554,0.5503],[0.2554,0.5737],[0.2866,0.5742],[0.2871,0.5498]]],
  [107, "FREE", [[0.2969,0.5449],[0.2979,0.5737],[0.3276,0.5713],[0.3291,0.5454]]],
  [108, "FREE", [[0.332,0.5449],[0.3325,0.5732],[0.3623,0.5728],[0.3618,0.5449]]],
  [109, "FREE", [[0.4497,0.5713],[0.4502,0.5952],[0.4839,0.5952],[0.4858,0.5713]]],
  [110, "SOLD", [[0.4863,0.5713],[0.4878,0.5962],[0.5166,0.5991],[0.5225,0.5947],[0.5215,0.5703]]],
  [111, "BLOCKED", [[0.5317,0.5718],[0.5327,0.5967],[0.5674,0.5957],[0.5674,0.5708]]],
  [112, "SOLD", [[0.5708,0.5483],[0.5703,0.5928],[0.6084,0.5811]]],
  [113, "SOLD", [[0.6133,0.5581],[0.6099,0.5684],[0.6401,0.5928],[0.6528,0.5669]]],
  [114, "SOLD", [[0.2163,0.5854],[0.2178,0.6221],[0.2393,0.6245],[0.2402,0.5845]]],
  [115, "SOLD", [[0.2446,0.583],[0.2422,0.6235],[0.2651,0.6226],[0.2651,0.585]]],
  [116, "FREE", [[0.269,0.584],[0.2676,0.6226],[0.2861,0.6255],[0.2871,0.585]]],
  [117, "UPCOMING", [[0.2979,0.5742],[0.2969,0.6035],[0.3257,0.605],[0.3281,0.5767]]],
  [118, "UPCOMING", [[0.332,0.5767],[0.3315,0.6045],[0.3618,0.604],[0.3613,0.5762]]],
  [119, "UPCOMING", [[0.3735,0.5728],[0.3745,0.6001],[0.4038,0.5986],[0.4043,0.5728]]],
  [120, "UPCOMING", [[0.4082,0.5728],[0.4087,0.5996],[0.4385,0.6001],[0.4399,0.5728]]],
  [121, "FREE", [[0.6099,0.5825],[0.5708,0.5928],[0.5703,0.6157],[0.6094,0.6182]]],
  [122, "FREE", [[0.2964,0.6074],[0.2969,0.6353],[0.3271,0.6353],[0.3267,0.6074]]],
  [123, "FREE", [[0.3315,0.6079],[0.3311,0.6353],[0.3618,0.6333],[0.3618,0.6079]]],
  [124, "SOLD", [[0.3735,0.6035],[0.374,0.6323],[0.4038,0.6313],[0.4033,0.604]]],
  [125, "FREE", [[0.439,0.604],[0.4072,0.604],[0.4067,0.6309],[0.437,0.6313]]],
  [126, "FREE", [[0.5317,0.5996],[0.5327,0.625],[0.5674,0.6245],[0.5664,0.5996]]],
  [127, "FREE", [[0.5708,0.6162],[0.5703,0.6455],[0.6104,0.645],[0.6099,0.6187]]],
  [128, "FREE", [[0.6587,0.6206],[0.645,0.6123],[0.6226,0.6191],[0.6216,0.645],[0.6602,0.647]]],
  [129, "FREE", [[0.2197,0.627],[0.2197,0.6602],[0.2524,0.6616],[0.2534,0.6284]]],
  [130, "FREE", [[0.2603,0.625],[0.2563,0.6606],[0.2852,0.6616],[0.2856,0.626]]],
  [131, "FREE", [[0.2959,0.6396],[0.2974,0.6616],[0.3271,0.6616],[0.3271,0.6392]]],
  [132, "FREE", [[0.3306,0.6392],[0.3315,0.6621],[0.3618,0.6611],[0.3584,0.6387]]],
  [133, "FREE", [[0.3726,0.6362],[0.374,0.6631],[0.4038,0.6626],[0.4023,0.6357]]],
  [134, "FREE", [[0.4067,0.6362],[0.4067,0.6631],[0.4355,0.6621],[0.436,0.6353]]],
  [135, "FREE", [[0.6709,0.6313],[0.6709,0.6641],[0.708,0.6538]]],
  [136, "UPCOMING", [[0.7451,0.624],[0.729,0.6562],[0.7505,0.6665],[0.7661,0.6323]]],
  [137, "SOLD", [[0.77,0.6318],[0.7544,0.667],[0.7744,0.6772],[0.79,0.6436]]],
  [138, "FREE", [[0.2563,0.6714],[0.2568,0.6987],[0.2852,0.6978],[0.2856,0.6719]]],
  [139, "FREE", [[0.7124,0.6562],[0.6709,0.6646],[0.6704,0.6836],[0.7017,0.6851]]],
  [140, "FREE", [[0.7124,0.6567],[0.7095,0.7017],[0.731,0.7026],[0.7324,0.6694]]],
  [141, "FREE", [[0.7944,0.6436],[0.7773,0.6777],[0.7979,0.688],[0.8145,0.6553]]],
  [142, "FREE", [[0.8164,0.6558],[0.8008,0.6895],[0.8257,0.7012],[0.8345,0.6665],[0.8262,0.6567]]],
  [143, "UPCOMING", [[0.2207,0.6704],[0.2212,0.7046],[0.2529,0.7041],[0.2529,0.6714]]],
  [144, "BLOCKED", [[0.2969,0.6714],[0.2954,0.6997],[0.3208,0.7007],[0.3223,0.6729]]],
  [145, "SOLD", [[0.355,0.6724],[0.3267,0.6724],[0.3247,0.6992],[0.354,0.7017]]],
  [146, "SOLD", [[0.3589,0.6729],[0.3589,0.7012],[0.3936,0.7012],[0.3926,0.6724]]],
  [147, "FREE", [[0.397,0.6729],[0.3979,0.7021],[0.4331,0.7012],[0.4336,0.6724]]],
  [148, "FREE", [[0.6704,0.6885],[0.6709,0.7119],[0.7056,0.7134],[0.7065,0.688]]],
  [149, "FREE", [[0.7368,0.6709],[0.7349,0.7012],[0.7661,0.7026],[0.7666,0.6846]]],
  [150, "FREE", [[0.2212,0.7051],[0.2217,0.7363],[0.252,0.7397],[0.2529,0.7046]]],
  [151, "UPCOMING", [[0.2568,0.7012],[0.2559,0.7329],[0.2852,0.7329],[0.2856,0.7026]]],
  [152, "FREE", [[0.2959,0.7036],[0.2944,0.7329],[0.3203,0.7339],[0.3213,0.7046]]],
  [153, "FREE", [[0.3252,0.7046],[0.3247,0.7329],[0.3535,0.7344],[0.3545,0.7046]]],
  [154, "BOOKED", [[0.3594,0.7046],[0.3579,0.7334],[0.3867,0.7349],[0.3877,0.7065]]],
  [155, "SOLD", [[0.3911,0.7065],[0.3921,0.7349],[0.4312,0.7295],[0.4316,0.7056]]],
  [156, "FREE", [[0.7056,0.7153],[0.6709,0.7153],[0.6704,0.7368],[0.7061,0.7373]]],
  [157, "SOLD", [[0.7104,0.7056],[0.7095,0.7373],[0.7373,0.7373],[0.7378,0.7075]]],
  [158, "FREE", [[0.7422,0.707],[0.7402,0.7368],[0.7656,0.7383],[0.7666,0.708]]],
  [159, "SOLD", [[0.7764,0.689],[0.7759,0.7363],[0.792,0.7373],[0.7939,0.6973]]],
  [160, "BOOKED", [[0.7979,0.7002],[0.7964,0.7363],[0.8179,0.7373],[0.8242,0.7104]]],
  [161, "UPCOMING", [[0.2954,0.7432],[0.2944,0.7739],[0.3184,0.7744],[0.3193,0.7437]]],
  [162, "SOLD", [[0.3242,0.7441],[0.3228,0.7734],[0.3516,0.7749],[0.3525,0.7451]]],
  [163, "FREE", [[0.3569,0.7441],[0.3555,0.7744],[0.3789,0.7759],[0.3833,0.7686],[0.3818,0.7451]]],
  [164, "FREE", [[0.3853,0.7446],[0.3848,0.7759],[0.4136,0.7769],[0.4121,0.7451]]],
  [165, "FREE", [[0.4385,0.7383],[0.416,0.7441],[0.4155,0.7773],[0.439,0.7769]]],
  [166, "UPCOMING", [[0.4409,0.7402],[0.4419,0.7778],[0.4668,0.7783],[0.4663,0.7393]]],
  [167, "SOLD", [[0.4692,0.7383],[0.4673,0.7783],[0.4907,0.7778],[0.4917,0.7402]]],
  [168, "UPCOMING", [[0.4946,0.7407],[0.4922,0.772],[0.498,0.7783],[0.5156,0.7798],[0.5171,0.7417]]],
  [169, "FREE", [[0.5225,0.7388],[0.52,0.7607],[0.5371,0.7632],[0.5205,0.7632],[0.5195,0.7788],[0.5405,0.7798],[0.5425,0.7402]]],
  [170, "FREE", [[0.5454,0.7393],[0.5449,0.7788],[0.5654,0.7778],[0.5659,0.7407]]],
  [171, "UPCOMING", [[0.5684,0.7407],[0.5693,0.7788],[0.583,0.7793],[0.5908,0.77],[0.5913,0.7412]]],
  [172, "BOOKED", [[0.5938,0.7407],[0.5938,0.7656],[0.5981,0.7427],[0.5977,0.7666],[0.6299,0.7803],[0.6304,0.7412]]],
  [173, "UPCOMING", [[0.6665,0.7471],[0.6665,0.7671],[0.6987,0.7754],[0.7012,0.7466]]],
  [174, "UPCOMING", [[0.7759,0.7412],[0.7764,0.7632],[0.8135,0.7617],[0.8164,0.7402]]],
  [175, "UPCOMING", [[0.6338,0.7402],[0.6328,0.7812],[0.6543,0.7852],[0.6636,0.77],[0.6636,0.7471]]],
  [176, "SOLD", [[0.7056,0.7471],[0.6992,0.7754],[0.731,0.7822],[0.7324,0.7485]]],
  [177, "FREE", [[0.7373,0.7476],[0.7368,0.7856],[0.7661,0.8022],[0.7666,0.749]]],
  [178, "SOLD", [[0.7759,0.7666],[0.7773,0.792],[0.8066,0.792],[0.811,0.7656]]],
  [179, "FREE", [[0.2944,0.7769],[0.2935,0.811],[0.3203,0.813],[0.3213,0.7783]]],
  [180, "FREE", [[0.3257,0.7773],[0.3242,0.8125],[0.3569,0.8101],[0.3584,0.7783]]],
  [181, "FREE", [[0.7764,0.7959],[0.7788,0.8145],[0.8022,0.8267],[0.8066,0.7959]]],
  [182, "FREE", [[0.2534,0.8154],[0.2324,0.8208],[0.229,0.854],[0.2549,0.854]]],
  [183, "FREE", [[0.3184,0.8223],[0.2939,0.8228],[0.2939,0.853],[0.3193,0.8516]]],
  [184, "SOLD", [[0.3237,0.8228],[0.3228,0.8516],[0.3511,0.853],[0.355,0.8252]]],
  [185, "BOOKED", [[0.2598,0.8218],[0.2583,0.8535],[0.2822,0.854],[0.2837,0.8237]]],
  [186, "FREE", [[0.2295,0.8564],[0.2329,0.8838],[0.2559,0.8853],[0.2568,0.8579]]],
  [187, "BOOKED", [[0.2612,0.8569],[0.2603,0.8853],[0.2812,0.8848],[0.2822,0.8589]]],
  [188, "BOOKED", [[0.2939,0.8555],[0.2915,0.8848],[0.3184,0.8853],[0.3193,0.8569]]],
  [189, "BLOCKED", [[0.3521,0.8564],[0.3237,0.856],[0.3208,0.8848],[0.3481,0.8857]]],
  [190, "FREE", [[0.2329,0.8945],[0.2378,0.9185],[0.2783,0.918],[0.2812,0.895]]],
  [191, "FREE", [[0.2935,0.895],[0.313,0.9062],[0.3149,0.9229],[0.3457,0.9243],[0.3472,0.895]]],
  [192, "FREE", [[0.2373,0.9189],[0.2456,0.9458],[0.2681,0.9492],[0.2754,0.9209]]],
  [193, "FREE", [[0.2764,0.9199],[0.2686,0.9492],[0.3066,0.9536],[0.3062,0.9326],[0.2939,0.9448],[0.2959,0.936],[0.2764,0.9277]]],
  [194, "FREE", [[0.3066,0.9321],[0.3071,0.9536],[0.3438,0.9541],[0.3447,0.9253],[0.3149,0.9233]]],
];

const W = 1024;
const H = 1024;
const MIN_K = 0.25;
const MAX_K = 14;

/* ───────────────────────────── mock API (swap for fetch) ───────────────────────────── */

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ── IndexedDB persistence: uploaded layout + statuses/history survive reload.
   Falls back to in-memory if IndexedDB is unavailable. Swap for a backend DB when sellers share data. ── */
type StoredPlot = Plot & { history: HistoryEntry[] };
export interface DxfPlotInput { plotNumber: string; geometry: NormPoint[] }
/** Non-plot CAD geometry (roads, boundary, amenities) rendered under the plots. */
export interface LayoutFeature {
  kind: "boundary" | "road" | "amenity" | "block" | "stroke" | "dot";
  label: string | null;
  layer: string;
  geometry: NormPoint[];
}

let dbPromise: Promise<IDBDatabase> | null = null;
function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
    const r = indexedDB.open("plot-inventory-db", 1);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains("plots")) r.result.createObjectStore("plots", { keyPath: "id" });
      if (!r.result.objectStoreNames.contains("meta")) r.result.createObjectStore("meta", { keyPath: "id" });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbPromise;
}
async function storeAll<T>(store: string): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const r = db.transaction(store).objectStore(store).getAll();
    r.onsuccess = () => resolve(r.result as T[]);
    r.onerror = () => reject(r.error);
  });
}
async function storeGet<T>(store: string, key: string): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const r = db.transaction(store).objectStore(store).get(key);
    r.onsuccess = () => resolve(r.result as T | undefined);
    r.onerror = () => reject(r.error);
  });
}
async function storePut(store: string, value: unknown): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const r = db.transaction(store, "readwrite").objectStore(store).put(value);
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
  });
}
async function replaceAllPlots(records: StoredPlot[], name: string, layout: LayoutFeature[] = []): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["plots", "meta"], "readwrite");
    const ps = tx.objectStore("plots");
    ps.clear();
    for (const rec of records) ps.put(rec);
    tx.objectStore("meta").put({ id: "dataset", name, source: "dxf", layout });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function createMockApi() {
  let cache: Map<number, StoredPlot> | null = null;
  let datasetName: string | null = null;
  let layoutFeatures: LayoutFeature[] = [];
  let seq = 1;
  const seedCache = () => new Map<number, StoredPlot>(
    SEED.map(([id, status, geometry]) => [
      id,
      { id, plotNumber: String(id), blockName: null, areaSqft: null, facing: null, ratePerSqft: null, totalPrice: null, status, rowVersion: 1, geometry, history: [] } as StoredPlot,
    ]),
  );
  const load = async (): Promise<Map<number, StoredPlot>> => {
    if (cache) return cache;
    try {
      const rows = await storeAll<StoredPlot>("plots");
      const meta = await storeGet<{ id: string; name: string; layout?: LayoutFeature[] }>("meta", "dataset");
      if (meta?.name) datasetName = meta.name;
      if (meta?.layout) layoutFeatures = meta.layout;
      cache = rows.length ? new Map(rows.map((r) => [r.id, { ...r, history: r.history ?? [] }])) : seedCache();
    } catch {
      cache = seedCache();
    }
    return cache;
  };
  const persist = async (p: StoredPlot) => { try { await storePut("plots", p); } catch { /* in-memory only */ } };
  const strip = ({ history: _history, ...rest }: StoredPlot): Plot => rest;
  return {
    /** GET /api/v1/projects/{id}/map  → { plots: Plot[] } */
    async getPlots(): Promise<Plot[]> {
      await sleep(100);
      return Array.from((await load()).values()).map(strip);
    },
    async getDatasetName(): Promise<string | null> {
      await load();
      return datasetName;
    },
    async getLayout(): Promise<LayoutFeature[]> {
      await load();
      return layoutFeatures;
    },
    /** PUT /api/v1/plots/{id}/status  body { newStatus, remarks, expectedVersion }  (409 stale, 422 illegal) */
    async updateStatus(id: number, newStatus: PlotStatus, remarks: string, expectedVersion: number) {
      await sleep(150);
      const plots = await load();
      const p = plots.get(id);
      if (!p) throw new ApiError(404, "Plot not found.");
      if (p.rowVersion !== expectedVersion) throw new ApiError(409, "This plot was changed by someone else. Reload and try again.");
      if (!ALLOWED[p.status].includes(newStatus)) throw new ApiError(422, `A ${p.status} plot cannot be changed to ${newStatus}.`);
      const next: StoredPlot = {
        ...p, status: newStatus, rowVersion: p.rowVersion + 1,
        history: [
          { id: seq++, plotId: id, oldStatus: p.status, newStatus, remarks: remarks.trim() || null, changedBy: "You", changedAt: new Date().toISOString() },
          ...p.history,
        ],
      };
      plots.set(id, next);
      await persist(next);
      return strip(next);
    },
    /** PUT /api/v1/plots/{id}/details */
    async updateDetails(
      id: number,
      patch: Pick<Plot, "blockName" | "areaSqft" | "facing" | "ratePerSqft" | "totalPrice">,
      expectedVersion: number,
    ) {
      await sleep(100);
      const plots = await load();
      const p = plots.get(id);
      if (!p) throw new ApiError(404, "Plot not found.");
      if (p.rowVersion !== expectedVersion) throw new ApiError(409, "This plot was changed by someone else. Reload and try again.");
      const next: StoredPlot = { ...p, ...patch, rowVersion: p.rowVersion + 1 };
      plots.set(id, next);
      await persist(next);
      return strip(next);
    },
    /** GET /api/v1/plots/{id}/history */
    async getHistory(id: number): Promise<HistoryEntry[]> {
      await sleep(60);
      return [...((await load()).get(id)?.history ?? [])];
    },
    /** Replaces the layout with DXF-detected plots, preserving status/history by plot number, then position. */
    async importDxf(input: DxfPlotInput[], name: string, layout: LayoutFeature[] = []): Promise<{ plots: Plot[]; layout: LayoutFeature[] }> {
      const old = Array.from((await load()).values());
      const used = new Set<number>();
      const merged: StoredPlot[] = input.map((p, i) => {
        let match = old.find((o) => !used.has(o.id) && o.plotNumber.toLowerCase() === p.plotNumber.toLowerCase());
        if (!match) {
          const [cx, cy] = centroid(p.geometry);
          let best: StoredPlot | undefined;
          let bd = 0.03;
          for (const o of old) {
            if (used.has(o.id)) continue;
            const [ox, oy] = centroid(o.geometry);
            const d = Math.hypot(ox - cx, oy - cy);
            if (d < bd) { bd = d; best = o; }
          }
          match = best;
        }
        if (match) used.add(match.id);
        return {
          id: i + 1, plotNumber: p.plotNumber,
          blockName: match?.blockName ?? p.plotNumber.match(/^[A-Za-z]+/)?.[0] ?? null,
          areaSqft: match?.areaSqft ?? null, facing: match?.facing ?? null,
          ratePerSqft: match?.ratePerSqft ?? null, totalPrice: match?.totalPrice ?? null,
          status: match?.status ?? "FREE", rowVersion: match?.rowVersion ?? 1,
          geometry: p.geometry, history: match ? [...match.history] : [],
        };
      });
      cache = new Map(merged.map((p) => [p.id, p]));
      datasetName = name;
      layoutFeatures = layout;
      try { await replaceAllPlots(merged, name, layout); } catch { /* in-memory only */ }
      return { plots: merged.map(strip), layout };
    },
  };
}

/** Layer names classify by whole words (per DXF convention): dim/title/reference layers are skipped, others are geometry. */
function layerTokens(layer: unknown): string[] {
  return String(layer ?? "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/** Rebuild plot polygons from LINE / open-polyline segments (plots drawn as separate lines, not closed polylines).
 *  Splits segments at intersections/T-junctions, then traces minimal faces of the planar segment graph. */
export function reconstructPolygonsFromSegments(ents: any[], includeRoads = false): [number, number][][] { // eslint-disable-line @typescript-eslint/no-explicit-any
  type Seg = { a: [number, number]; b: [number, number]; layer: string };
  const segs: Seg[] = [];
  const pushSeg = (a: [number, number], b: [number, number], layer: string) => {
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-9) segs.push({ a, b, layer }); // zero-length entities carry no profile
  };
  for (const en of ents) {
    const vs = en.vertices ?? [];
    if (en.type === "LINE" && vs.length >= 2) pushSeg([vs[0].x, vs[0].y], [vs[1].x, vs[1].y], en.layer ?? "");
    else if ((en.type === "LWPOLYLINE" || en.type === "POLYLINE") && vs.length >= 2) {
      for (let i = 0; i + 1 < vs.length; i++) pushSeg([vs[i].x, vs[i].y], [vs[i + 1].x, vs[i + 1].y], en.layer ?? "");
    } else if (en.type === "ARC" && en.center && en.radius > 0) {
      let a0 = en.startAngle ?? 0, a1 = en.endAngle ?? 0;
      if (a1 < a0) a1 += Math.PI * 2;
      const steps = Math.max(2, Math.ceil((a1 - a0) / (Math.PI / 8)));
      let prev: [number, number] | null = null;
      for (let k = 0; k <= steps; k++) {
        const ang = a0 + ((a1 - a0) * k) / steps;
        const pt: [number, number] = [en.center.x + en.radius * Math.cos(ang), en.center.y + en.radius * Math.sin(ang)];
        if (prev) pushSeg(prev, pt, en.layer ?? "");
        prev = pt;
      }
    }
  }
  const hasPlotLayer = segs.some((s) => layerTokens(s.layer).some((t) => t === "plot" || t === "plots"));
  const cand = segs.filter((s) => {
    const t = layerTokens(s.layer);
    if (t.some((x) => ["dim", "dimension", "dimensions", "title", "border", "text"].includes(x))) return false;
    if (includeRoads) return true;
    return hasPlotLayer
      ? t.some((x) => ["plot", "plots", "boundary", "site"].includes(x))
      : !t.some((x) => ["road", "roads", "street", "drive"].includes(x));
  });
  if (cand.length < 3) return [];

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of cand) for (const [x, y] of [s.a, s.b]) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const diag = Math.hypot(maxX - minX, maxY - minY) || 1;
  const tol = diag * 1e-4;
  const cross2 = (ux: number, uy: number, vx: number, vy: number) => ux * vy - uy * vx;
  const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

  const splits = cand.map(() => [0, 1]);
  for (let i = 0; i < cand.length; i++) {
    for (let j = i + 1; j < cand.length; j++) {
      const A = cand[i], B = cand[j];
      if (Math.max(A.a[0], A.b[0]) < Math.min(B.a[0], B.b[0]) - tol || Math.max(B.a[0], B.b[0]) < Math.min(A.a[0], A.b[0]) - tol ||
          Math.max(A.a[1], A.b[1]) < Math.min(B.a[1], B.b[1]) - tol || Math.max(B.a[1], B.b[1]) < Math.min(A.a[1], A.b[1]) - tol) continue;
      const rx = A.b[0] - A.a[0], ry = A.b[1] - A.a[1], sx = B.b[0] - B.a[0], sy = B.b[1] - B.a[1];
      const denom = cross2(rx, ry, sx, sy);
      const qpx = B.a[0] - A.a[0], qpy = B.a[1] - A.a[1];
      if (Math.abs(denom) < 1e-12) {
        if (Math.abs(cross2(qpx, qpy, rx, ry)) > tol * Math.hypot(rx, ry)) continue; // parallel, not collinear
        const ll = rx * rx + ry * ry, mm = sx * sx + sy * sy;
        if (!ll || !mm) continue;
        for (const p of [B.a, B.b]) { const t = ((p[0] - A.a[0]) * rx + (p[1] - A.a[1]) * ry) / ll; if (t >= -1e-9 && t <= 1 + 1e-9) splits[i].push(clamp01(t)); }
        for (const p of [A.a, A.b]) { const u = ((p[0] - B.a[0]) * sx + (p[1] - B.a[1]) * sy) / mm; if (u >= -1e-9 && u <= 1 + 1e-9) splits[j].push(clamp01(u)); }
        continue;
      }
      const t = cross2(qpx, qpy, sx, sy) / denom;
      const u = cross2(qpx, qpy, rx, ry) / denom;
      if (t >= -1e-9 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) { splits[i].push(clamp01(t)); splits[j].push(clamp01(u)); }
    }
  }

  const nodes: [number, number][] = [];
  const nodeByKey = new Map<string, number>();
  const nodeId = (x: number, y: number) => {
    const k = `${Math.round(x / tol)},${Math.round(y / tol)}`;
    let id = nodeByKey.get(k);
    if (id === undefined) { id = nodes.length; nodes.push([x, y]); nodeByKey.set(k, id); }
    return id;
  };
  const adj = new Map<number, Set<number>>();
  const addEdge = (u: number, v: number) => {
    if (u === v) return;
    if (!adj.has(u)) adj.set(u, new Set());
    if (!adj.has(v)) adj.set(v, new Set());
    adj.get(u)!.add(v); adj.get(v)!.add(u);
  };
  cand.forEach((s, idx) => {
    const ts = [...new Set(splits[idx].map((t) => +t.toFixed(9)))].sort((a, b) => a - b);
    let prev = -1;
    for (const t of ts) {
      const id = nodeId(s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t);
      if (prev >= 0) addEdge(prev, id);
      prev = id;
    }
  });

  const sortedNbrs = new Map<number, number[]>();
  for (const [n, set] of adj) {
    sortedNbrs.set(n, [...set].sort((p, q) =>
      Math.atan2(nodes[p][1] - nodes[n][1], nodes[p][0] - nodes[n][0]) - Math.atan2(nodes[q][1] - nodes[n][1], nodes[q][0] - nodes[n][0])));
  }
  const visitedDir = new Set<string>();
  const seenFace = new Set<string>();
  const faces: [number, number][][] = [];
  const totalArea = (maxX - minX) * (maxY - minY);
  for (const [startU, nbrs] of sortedNbrs) {
    for (const startV of nbrs) {
      if (visitedDir.has(`${startU}>${startV}`)) continue;
      const path = [startU];
      let prev = startU, cur = startV, closed = false;
      for (let step = 0; step <= adj.size + 2; step++) {
        visitedDir.add(`${prev}>${cur}`);
        if (cur === startU) { closed = true; break; }
        path.push(cur);
        const ns = sortedNbrs.get(cur)!;
        const next = ns[(ns.indexOf(prev) - 1 + ns.length) % ns.length]; // clockwise next: keeps the face on the left
        prev = cur; cur = next;
      }
      if (!closed || path.length < 3) continue;
      let area2 = 0;
      for (let i2 = 0; i2 < path.length; i2++) {
        const [x1, y1] = nodes[path[i2]], [x2, y2] = nodes[path[(i2 + 1) % path.length]];
        area2 += x1 * y2 - x2 * y1;
      }
      if (area2 <= 0 || area2 / 2 < totalArea * 0.0005) continue; // CCW interior faces only
      const sig = [...new Set(path)].sort((a, b) => a - b).join(",");
      if (seenFace.has(sig)) continue;
      seenFace.add(sig);
      faces.push(path.map((n) => nodes[n]));
    }
  }
  return faces;
}

/** DXF → plots: closed polylines (layer PLOTS if present, else all closed minus road/boundary/lake layers),
 *  nearest TEXT/MTEXT label becomes the plot number, coordinates normalized to 0–1 (CAD y-up flipped). */
export function parseDxfLayout(text: string): { plots: DxfPlotInput[]; features: LayoutFeature[] } {
  const clean = text.replace(/^﻿/, "").replace(/\0/g, ""); // strip BOM + nulls from messy exports
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let dxf: any;
  try { dxf = new DxfParser().parseSync(clean); }
  catch { dxf = new DxfParser().parseSync(clean.replace(/[^\x09\x0A\x0D\x20-\x7E\x80-\xFF]/g, "")); } // recover-tolerant retry for messy exports

  // Explode INSERTs (blocks) into modelspace entities, composing transforms; CIRCLE/ARC become polyline vertices.
  type Mat = [number, number, number, number, number, number];
  const compose = (o: Mat, i: Mat): Mat => [o[0] * i[0] + o[2] * i[1], o[1] * i[0] + o[3] * i[1], o[0] * i[2] + o[2] * i[3], o[1] * i[2] + o[3] * i[3], o[0] * i[4] + o[2] * i[5] + o[4], o[1] * i[4] + o[3] * i[5] + o[5]];
  const applyPt = (m: Mat, p: { x: number; y: number }) => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
  const blocks = dxf.blocks ?? {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const explode = (list: any[], mat: Mat, depth: number): any[] => list.flatMap((en) => {
    if (en.type === "INSERT") {
      const blk = blocks[en.name];
      if (!blk || depth > 4) return [];
      const rot = (((en.rotation ?? 0) * Math.PI) / 180), cos = Math.cos(rot), sin = Math.sin(rot), sx = en.xScale ?? 1, sy = en.yScale ?? 1;
      const local: Mat = [cos * sx, sin * sx, -sin * sy, cos * sy, en.position?.x ?? 0, en.position?.y ?? 0];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return explode(blk.entities ?? [], compose(mat, local), depth + 1).map((c: any) => (c.layer === "0" ? { ...c, layer: en.layer ?? c.layer } : c));
    }
    if (en.type === "CIRCLE" && en.center && en.radius > 0) {
      const vs = Array.from({ length: 24 }, (_, i) => { const a = (i / 24) * Math.PI * 2; return applyPt(mat, { x: en.center.x + en.radius * Math.cos(a), y: en.center.y + en.radius * Math.sin(a) }); });
      return [{ ...en, type: "LWPOLYLINE", vertices: vs, shape: true }];
    }
    if (en.type === "ARC" && en.center && en.radius > 0) {
      let a0 = en.startAngle ?? 0, a1 = en.endAngle ?? 0;
      if (a1 < a0) a1 += Math.PI * 2;
      const steps = Math.max(2, Math.ceil((a1 - a0) / (Math.PI / 8)));
      const vs = Array.from({ length: steps + 1 }, (_, k) => { const a = a0 + ((a1 - a0) * k) / steps; return applyPt(mat, { x: en.center.x + en.radius * Math.cos(a), y: en.center.y + en.radius * Math.sin(a) }); });
      return [{ ...en, type: "LWPOLYLINE", vertices: vs, shape: false }];
    }
    const out = { ...en };
    if (out.vertices) out.vertices = out.vertices.map((v: { x: number; y: number }) => applyPt(mat, v));
    for (const k of ["startPoint", "endPoint", "insertionPoint", "position", "center"]) if (out[k]) out[k] = applyPt(mat, out[k]);
    return [out];
  });
  const exploded = explode(dxf.entities ?? [], [1, 0, 0, 1, 0, 0], 0);
  const layerTable = dxf.tables?.layer?.layers ?? {};
  const hiddenLayers = new Set(
    Object.entries(layerTable)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter(([, l]: any) => l?.frozen || l?.visible === false)
      .map(([n]) => n.toUpperCase()),
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ents: any[] = exploded.filter((en: any) => !hiddenLayers.has(String(en.layer ?? "").toUpperCase()));
  console.info("[DXF summary]", { units: dxf.header?.["$INSUNITS"] ?? "?", entities: ents.length, hiddenLayers: [...hiddenLayers] });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const closedRaw = ents.filter((en: any) => {
    if (en.type !== "LWPOLYLINE" && en.type !== "POLYLINE") return false;
    const vs = en.vertices ?? [];
    if (vs.length < 3) return false;
    return en.shape === true || en.closed === true ||
      Math.hypot(vs[0].x - vs[vs.length - 1].x, vs[0].y - vs[vs.length - 1].y) < 1e-6;
  });
  // Drawing check: nothing drawn twice — dedupe identical profiles on the same layer.
  const seenSig = new Set<string>();
  const closedPolys = closedRaw.filter((en) => {
    const k = `${en.layer ?? ""}|${(en.vertices ?? []).map((v: { x: number; y: number }) => `${Math.round(v.x * 1000)},${Math.round(v.y * 1000)}`).sort().join(";")}`;
    if (seenSig.has(k)) return false;
    seenSig.add(k);
    return true;
  });
  const hasPlotsLayer = closedPolys.some((en) => layerTokens(en.layer).some((t) => t === "plot" || t === "plots"));
  const excludedToks = new Set(["road", "roads", "boundary", "lake", "title", "border", "frame", "park", "green"]);
  const plotEnts = closedPolys.filter((en) => {
    const t = layerTokens(en.layer);
    return hasPlotsLayer ? t.some((x) => x === "plot" || x === "plots") : !t.some((x) => excludedToks.has(x));
  });

  // Closed polylines preferred; if plots are drawn as LINE segments, reconstruct faces from the segment network.
  const raw: [number, number][][] = plotEnts.length > 0 ? plotEnts.map((en) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let vs = en.vertices.map((v: any) => [v.x, v.y] as [number, number]);
    const last = vs[vs.length - 1];
    if (vs.length > 3 && Math.hypot(vs[0][0] - last[0], vs[0][1] - last[1]) < 1e-6) vs = vs.slice(0, -1);
    return vs;
  }) : reconstructPolygonsFromSegments(ents);
  if (raw.length === 0) return { plots: [], features: [] };

  // Complete-layout features: every other closed polyline, classified by layer.
  const avg = (ring: [number, number][]): [number, number] =>
    [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
  const rawFeatures: { kind: LayoutFeature["kind"]; layer: string; ring: [number, number][] }[] = [];
  if (plotEnts.length > 0) {
    const plotSet = new Set(plotEnts);
    for (const en of closedPolys) {
      if (plotSet.has(en)) continue;
      const layer = String(en.layer ?? "");
      const lt = layerTokens(layer);
      if (lt.some((x) => ["dim", "dimension", "dimensions", "title", "border", "north", "arrow"].includes(x))) continue;
      const kind: LayoutFeature["kind"] = lt.some((x) => ["road", "roads", "street", "drive"].includes(x)) ? "road"
        : lt.some((x) => ["amenit", "amenity", "amenities", "park", "plaza", "club", "clubhouse", "garden", "lake", "pond", "pool", "play", "school", "common", "commercial", "community", "landscape", "tower", "towers", "building", "facility"].includes(x)) ? "amenity"
        : lt.some((x) => ["boundary", "perimeter", "property", "site"].includes(x)) ? "boundary"
        : lt.some((x) => x === "block") ? "block" : "amenity";
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let vs = en.vertices.map((v: any) => [v.x, v.y] as [number, number]);
      const last = vs[vs.length - 1];
      if (vs.length > 3 && Math.hypot(vs[0][0] - last[0], vs[0][1] - last[1]) < 1e-6) vs = vs.slice(0, -1);
      if (vs.length >= 3) rawFeatures.push({ kind, layer, ring: vs });
    }
  } else {
    const allFaces = reconstructPolygonsFromSegments(ents, true);
    let pMinX = Infinity, pMinY = Infinity, pMaxX = -Infinity, pMaxY = -Infinity;
    for (const ring of raw) for (const [x, y] of ring) {
      if (x < pMinX) pMinX = x; if (x > pMaxX) pMaxX = x;
      if (y < pMinY) pMinY = y; if (y > pMaxY) pMaxY = y;
    }
    for (const face of allFaces) {
      const c = avg(face);
      const fw = Math.max(...face.map((p) => p[0])) - Math.min(...face.map((p) => p[0]));
      const fh = Math.max(...face.map((p) => p[1])) - Math.min(...face.map((p) => p[1]));
      if (raw.some((r) => { const pc = avg(r); return Math.hypot(pc[0] - c[0], pc[1] - c[1]) < Math.hypot(fw, fh) * 0.25; })) continue;
      const insidePlots = c[0] >= pMinX && c[0] <= pMaxX && c[1] >= pMinY && c[1] <= pMaxY;
      rawFeatures.push({ kind: insidePlots ? "amenity" : "road", layer: "", ring: face });
    }
  }

  // Generic remainder (auto-stored, no layer name needs to be listed in code):
  // POINTs → dots; open LINE/polyline strokes on non-plot, non-reference layers (tree symbols, centrelines).
  for (const en of ents) {
    const lt = layerTokens(en.layer);
    if (lt.some((x) => ["dim", "dimension", "dimensions", "title", "border", "north", "arrow", "text"].includes(x))) continue;
    if (en.type === "POINT" && en.position) {
      rawFeatures.push({ kind: "dot", layer: String(en.layer ?? ""), ring: [[en.position.x, en.position.y]] });
    } else if (plotEnts.length > 0 && (en.type === "LINE" || en.type === "LWPOLYLINE" || en.type === "POLYLINE")) {
      if (lt.some((x) => x === "plot" || x === "plots")) continue;
      const vs = en.vertices ?? [];
      const isClosed = en.shape === true || en.closed === true;
      if (vs.length >= 2 && !isClosed) {
        rawFeatures.push({ kind: "stroke", layer: String(en.layer ?? ""), ring: vs.map((v: { x: number; y: number }) => [v.x, v.y] as [number, number]) });
      }
    }
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ring of [...raw, ...rawFeatures.map((f) => f.ring)]) for (const [x, y] of ring) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  if (!rawFeatures.some((f) => f.kind === "boundary")) {
    rawFeatures.push({ kind: "boundary", layer: "", ring: [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]] });
  }
  const w = maxX - minX || 1, h = maxY - minY || 1;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const labels = ents.filter((en: any) => en.type === "TEXT" || en.type === "MTEXT").map((en: any) => {
    const pt = en.startPoint ?? en.insertionPoint ?? en.position;
    const label = String(en.text ?? "").replace(/\\[A-Za-z][^;]*;/g, "").replace(/[{}]/g, "").trim();
    return pt && label ? { text: label, x: pt.x, y: pt.y, layer: String(en.layer ?? "") } : null;
  }).filter((l: { text: string; x: number; y: number; layer: string } | null) => l !== null) as { text: string; x: number; y: number; layer: string }[];

  // Greedy nearest-label assignment (each label used once)
  const centre = (ring: [number, number][]) => [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length] as [number, number];
  const pairs: { d: number; pi: number; li: number }[] = [];
  raw.forEach((ring, pi) => {
    const [cx, cy] = centre(ring);
    labels.forEach((l, li) => pairs.push({ d: Math.hypot(l.x - cx, l.y - cy), pi, li }));
  });
  pairs.sort((a, b) => a.d - b.d);
  const plotLabel = new Array<string | undefined>(raw.length);
  const usedLabels = new Set<number>();
  for (const { pi, li } of pairs) {
    if (plotLabel[pi] !== undefined || usedLabels.has(li)) continue;
    const [cx, cy] = centre(raw[pi]);
    const ringW = Math.max(...raw[pi].map((p) => p[0])) - Math.min(...raw[pi].map((p) => p[0]));
    const ringH = Math.max(...raw[pi].map((p) => p[1])) - Math.min(...raw[pi].map((p) => p[1]));
    if (Math.hypot(labels[li].x - cx, labels[li].y - cy) <= Math.hypot(ringW, ringH)) {
      plotLabel[pi] = labels[li].text;
      usedLabels.add(li);
    }
  }

  const seen = new Set<string>();
  const plots = raw.map((ring, i) => {
    let number = plotLabel[i] ?? String(i + 1);
    if (seen.has(number.toLowerCase())) { let k = 2; while (seen.has(`${number}-${k}`.toLowerCase())) k++; number = `${number}-${k}`; }
    seen.add(number.toLowerCase());
    return {
      plotNumber: number,
      geometry: ring.map(([x, y]) => [(x - minX) / w, 1 - (y - minY) / h] as NormPoint),
    };
  });
  const dimensionLike = (s: string) => /^\d+(?:\.\d+)?\s*(m\b|sq\.?m|meter)/i.test(s) || /^\d+\s*x\s*\d+/i.test(s);
  const kindLayerRe: Record<LayoutFeature["kind"], RegExp | null> = {
    boundary: /title/i, road: /road/i, amenity: /amenit|park|club|plaza|common|text/i, block: /block/i, stroke: null, dot: null,
  };
  const features: LayoutFeature[] = rawFeatures.map((f) => {
    const [cx, cy] = centre(f.ring);
    const layerRe = kindLayerRe[f.kind];
    const pool = labels.filter((l, li) => !usedLabels.has(li) && (layerRe?.test(l.layer) ? true : f.kind === "amenity" && !dimensionLike(l.text)));
    let label: string | null = null;
    let bd = Infinity;
    for (const l of pool) {
      if (dimensionLike(l.text) && !(layerRe?.test(l.layer) ?? false)) continue;
      const d = Math.hypot(l.x - cx, l.y - cy);
      if (d < bd) { bd = d; label = l.text; }
    }
    const fw = Math.max(...f.ring.map((p) => p[0])) - Math.min(...f.ring.map((p) => p[0]));
    const fh = Math.max(...f.ring.map((p) => p[1])) - Math.min(...f.ring.map((p) => p[1]));
    if (label && bd > Math.hypot(fw, fh)) label = null;
    if (f.kind === "stroke" || f.kind === "dot") label = null;
    return {
      kind: f.kind, layer: f.layer, label,
      geometry: f.ring.map(([x, y]) => [(x - minX) / w, 1 - (y - minY) / h] as NormPoint),
    };
  });
  return { plots, features };
}

export function parseDxfPlots(text: string): DxfPlotInput[] {
  return parseDxfLayout(text).plots;
}

/* ───────────────────────────── geometry helpers ───────────────────────────── */

const toPoints = (ring: NormPoint[]) => ring.map(([x, y]) => `${(x * W).toFixed(1)},${(y * H).toFixed(1)}`).join(" ");

function bbox(ring: NormPoint[]): NormPoint {
  if (ring.length === 0) return [0, 0];
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}
function centroid(ring: NormPoint[]): NormPoint {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[(i + 1) % ring.length];
    const f = x0 * y1 - x1 * y0;
    a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
  }
  if (Math.abs(a) < 1e-12) return bbox(ring);
  const c: NormPoint = [cx / (3 * a), cy / (3 * a)];
  const b = bbox(ring);
  return Math.hypot(c[0] - b[0], c[1] - b[1]) < 0.01 ? c : b; // concave plots: fall back to bbox centre
}

/* ───────────────────────────── static artwork ───────────────────────────── */

const MapBackground = memo(function MapBackground() {
  return (
    <g>
      <g className="amenities">
 <rect x="452.0" y="604.8" width="225.0" height="145.3" rx="6" fill="#8a8f6a"/>
 <rect x="455.7" y="609.5" width="222.7" height="136.0" rx="4" fill="#b9a67e"/>
 <g fill="#74b04a" opacity=".9"><rect x="467.0" y="645.2" width="9" height="9"/><rect x="467.0" y="658.3" width="9" height="9"/><rect x="467.0" y="671.4" width="9" height="9"/><rect x="480.1" y="645.2" width="9" height="9"/><rect x="480.1" y="658.3" width="9" height="9"/><rect x="480.1" y="671.4" width="9" height="9"/><rect x="493.2" y="645.2" width="9" height="9"/><rect x="493.2" y="658.3" width="9" height="9"/><rect x="493.2" y="671.4" width="9" height="9"/></g>
 <path d="M495.1,647.0 C525.1,628.3 572.0,637.7 573.9,670.5 C573.9,693.9 600.1,717.4 626.4,722.1 C600.1,740.8 553.3,745.5 525.1,729.6 C497.0,712.7 482.9,670.5 495.1,647.0Z" fill="#4aa0cf" stroke="#2a6d94" strokeWidth="1.2"/>
 <text x="542.0" y="698.6" className="lake">LAKE</text>
 <path d="M573.9,677.0 L677.0,667.7 L677.0,745.5 L618.9,745.5 L600.1,722.1Z" fill="#aab88a"/>
 <polygon points="614.2,684.5 645.2,682.7 647.0,705.2 626.4,710.8" fill="#6d7282"/>
 <text x="626.4" y="677.0" className="lake" style={{ fontSize: 6 }}>CLUB HOUSE AREA</text>
 <ellipse cx="246.6" cy="785.8" rx="28.1" ry="37.5" fill="#4aa0cf" stroke="#2a6d94" strokeWidth="1.2"/>
 <text x="248.5" y="798.9" className="lake" style={{ fontSize: 6 }}>LAKE 2</text>
 <circle cx="301.9" cy="935.9" r="15" fill="#74b04a" stroke="#d8d8c8" strokeWidth="2"/><circle cx="301.9" cy="935.9" r="5" fill="#c9c9b8"/>
 <polygon points="202.5,393.8 221.3,397.6 230.7,525.1 213.8,525.1" fill="#5f9e3c" opacity=".9"/>
 <polygon points="360.1,90.0 378.8,90.0 384.5,120.0 362.0,118.2" fill="#6fae45"/>
</g>
<g className="roads-extra" stroke="#8b8f86" strokeLinecap="round" fill="none">
 <path d="M347.0,63.8 L466.1,150.0" strokeWidth="9"/>
 <path d="M223.2,815.8 L234.4,975.2 L348.8,994.0" strokeWidth="7"/>
 <path d="M208.2,817.7 L221.3,817.7" strokeWidth="7"/>
</g>
    </g>
  );
});

const MapMarkers = memo(function MapMarkers() {
  return (
    <g id="markers"><g className="marker"><circle cx="405.1" cy="82.5" r="9.5"/><text x="405.1" y="86.5">1</text></g><g className="marker"><circle cx="370.4" cy="105.0" r="9.5"/><text x="370.4" y="109.0">2</text></g><g className="marker"><circle cx="692.0" cy="614.2" r="9.5"/><text x="692.0" y="618.2">3</text></g><g className="marker"><circle cx="645.2" cy="698.6" r="9.5"/><text x="645.2" y="702.6">4</text></g><g className="marker"><circle cx="523.3" cy="661.1" r="9.5"/><text x="523.3" y="665.1">5</text></g><g className="marker"><circle cx="196.9" cy="785.8" r="9.5"/><text x="196.9" y="789.8">6</text></g><g className="marker"><circle cx="204.4" cy="937.7" r="9.5"/><text x="204.4" y="941.7">7</text></g><g className="marker"><circle cx="211.9" cy="407.0" r="9.5"/><text x="211.9" y="411.0">8</text></g></g>
  );
});

const Compass = memo(function Compass() {
  return (
    <svg viewBox="30 826 128 124" className="pi-compass" role="img" aria-label="Compass: north is up">
      <g className="compass"><circle cx="93.8" cy="886.2" r="40" fill="rgba(0,0,0,.35)" stroke="#e8efe6" strokeWidth="1.2"/><circle cx="93.8" cy="886.2" r="31" fill="none" stroke="#e8efe6" strokeWidth=".5" opacity=".6"/>
<path d="M93.8,886.2 L90.2,882.6 L112.2,867.8Z" fill="#cfd6cb"/><path d="M93.8,886.2 L97.3,889.7 L112.2,867.8Z" fill="#9aa396"/><path d="M93.8,886.2 L97.3,882.6 L112.2,904.5Z" fill="#cfd6cb"/><path d="M93.8,886.2 L90.2,889.7 L112.2,904.5Z" fill="#9aa396"/><path d="M93.8,886.2 L97.3,889.7 L75.4,904.5Z" fill="#cfd6cb"/><path d="M93.8,886.2 L90.2,882.6 L75.4,904.5Z" fill="#9aa396"/><path d="M93.8,886.2 L90.2,889.7 L75.4,867.8Z" fill="#cfd6cb"/><path d="M93.8,886.2 L97.3,882.6 L75.4,867.8Z" fill="#9aa396"/><path d="M93.8,886.2 L93.8,879.7 L129.8,886.2Z" fill="#f1f4ee"/><path d="M93.8,886.2 L93.8,892.7 L129.8,886.2Z" fill="#b9c2b4"/><path d="M93.8,886.2 L100.3,886.2 L93.8,922.2Z" fill="#f1f4ee"/><path d="M93.8,886.2 L87.3,886.2 L93.8,922.2Z" fill="#b9c2b4"/><path d="M93.8,886.2 L93.8,892.7 L57.8,886.2Z" fill="#f1f4ee"/><path d="M93.8,886.2 L93.8,879.7 L57.8,886.2Z" fill="#b9c2b4"/><path d="M93.8,886.2 L87.3,886.2 L93.8,850.2Z" fill="#6ec1f2"/><path d="M93.8,886.2 L100.3,886.2 L93.8,850.2Z" fill="#3f93cc"/><circle cx="93.8" cy="886.2" r="2.5" fill="#1d2a22"/>
<text className="cn" x="93.8" y="841.2">N</text><text className="cd" x="144.8" y="890.2">E</text><text className="cd" x="93.8" y="944.2">S</text><text className="cd" x="42.8" y="890.2">W</text>
<text className="cs" x="126.8" y="856.2">NE</text><text className="cs" x="126.8" y="924.2">SE</text><text className="cs" x="60.8" y="924.2">SW</text><text className="cs" x="60.8" y="856.2">NW</text></g>
    </svg>
  );
});

/** Field texture behind the map (does not zoom, so the filters render once). */
const Backdrop = memo(function Backdrop() {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg className="pi-backdrop" preserveAspectRatio="xMidYMid slice" viewBox="0 0 1024 1024" aria-hidden>
      <defs>
        <filter id={`pi-field-${uid}`} x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.006 0.009" numOctaves="4" seed="9" />
          <feColorMatrix values="0 0 0 0 .22  0 0 0 0 .27  0 0 0 0 .08  .9 .6 0 0 -.1" />
        </filter>
        <filter id={`pi-fine-${uid}`} x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="3" />
          <feColorMatrix values="0 0 0 0 .1  0 0 0 0 .14  0 0 0 0 .04  0 0 0 .55 -.1" />
        </filter>
        <radialGradient id={`pi-vig-${uid}`} cx="50%" cy="50%" r="75%">
          <stop offset=".45" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity=".7" />
        </radialGradient>
      </defs>
      <rect width="1024" height="1024" fill="#4c5a22" />
      <rect width="1024" height="1024" filter={`url(#pi-field-${uid})`} />
      <rect width="1024" height="1024" filter={`url(#pi-fine-${uid})`} />
      <rect width="1024" height="1024" fill={`url(#pi-vig-${uid})`} />
    </svg>
  );
});

/* ───────────────────────────── plot layer ───────────────────────────── */

interface LayerProps {
  plots: Plot[];
  filter: PlotStatus[];
  zoomK: number;
  onSelect: (id: number) => void;
  onHover: (id: number | null, e?: React.PointerEvent) => void;
}

const PlotLayer = memo(function PlotLayer({ plots, filter, zoomK, onSelect, onHover }: LayerProps) {
  const shapes = useMemo(
    () =>
      new Map(
        plots.map((p) => {
          const [lx, ly] = centroid(p.geometry);
          return [p.id, { points: toPoints(p.geometry), lx: lx * W, ly: ly * H }] as const;
        }),
      ),
    [plots],
  );
  const filtering = filter.length > 0;
  return (
    <g>
      {plots.map((p) => {
        const dim = filtering && !filter.includes(p.status);
        const m = STATUS_META[p.status];
        // shortcut: tabIndex -1 — keyboard users select via search, avoiding 194 tab stops
        return (
          <polygon
            key={p.id}
            points={shapes.get(p.id)!.points}
            data-plot-id={p.id}
            fill={m.color}
            fillOpacity={dim ? 0.14 : 0.92}
            stroke="#25421a"
            strokeWidth={dim ? 0.5 : 1}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            style={{ cursor: dim ? "default" : "pointer", pointerEvents: dim ? "none" : "auto" }}
            role="button"
            tabIndex={-1}
            aria-label={`Plot ${p.plotNumber}, ${m.label}`}
            onClick={() => onSelect(p.id)}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onSelect(p.id))}
            onPointerEnter={(e) => onHover(p.id, e)}
            onPointerMove={(e) => onHover(p.id, e)}
            onPointerLeave={() => onHover(null)}
          />
        );
      })}
      {plots.map((p) => {
        const s = shapes.get(p.id)!;
        const dim = filtering && !filter.includes(p.status);
        let minX = Infinity, maxX = -Infinity;
        for (const [x] of p.geometry) { if (x < minX) minX = x; if (x > maxX) maxX = x; }
        const bw = (maxX - minX) * W;
        const fs = Math.min((p.plotNumber.length > 2 ? 11 : 12.5) / zoomK, (bw * 0.85) / Math.max(1, p.plotNumber.length * 0.62));
        return (
          <text
            key={p.id}
            x={s.lx}
            y={s.ly + fs * 0.35}
            textAnchor="middle"
            fontSize={fs}
            fontWeight={700}
            fontFamily="Arial, Helvetica, sans-serif"
            fill={STATUS_META[p.status].text}
            opacity={dim ? 0.25 : 1}
            pointerEvents="none"
          >
            {p.plotNumber}
          </text>
        );
      })}
    </g>
  );
});

/** Complete CAD layout under the plots: site boundary, roads (visible widths), blocks, amenities (park/clubhouse/lake…). */
const LayoutLayer = memo(function LayoutLayer({ features, zoomK, highlight, phase = "all" }: { features: LayoutFeature[]; zoomK: number; highlight: number[]; phase?: "all" | "base" | "highlight" }) {
  const priority: Record<LayoutFeature["kind"], number> = { boundary: 0, block: 1, amenity: 2, road: 3, stroke: 4, dot: 5 };
  const isTree = (f: LayoutFeature) => /tree|plant|shrub|foliage|canopy|vegetation|flora/i.test(`${f.layer} ${f.label ?? ""}`);
  const polyArea = (pts: NormPoint[]) => {
    if (pts.length < 3) return 0;
    let a = 0;
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
      a += x1 * y2 - x2 * y1;
    }
    return Math.abs(a) * 0.5;
  };
  const ordered = features
    .map((f, idx) => ({ f, idx, area: polyArea(f.geometry) }))
    .filter(({ idx }) => phase === "all" ? true : phase === "highlight" ? highlight.includes(idx) : !highlight.includes(idx))
    .sort((a, b) => (priority[a.f.kind] - priority[b.f.kind]) || (Number(isTree(a.f)) - Number(isTree(b.f))) || (b.area - a.area));
  const fillFor = (f: LayoutFeature) => {
    const s = `${f.layer} ${f.label ?? ""}`.toLowerCase();
    if (/lake|pond|pool|water/.test(s)) return "#4aa0cf";
    if (/tree|plant|shrub|foliage|canopy|vegetation|flora/.test(s)) return "#388e3c";
    if (/park|garden|landscape|green/.test(s)) return "#79a854";
    if (/club|commercial|community|plaza|tower|building/.test(s)) return "#a79b7d";
    return "#8a9070";
  };
  return (
    <g pointerEvents="none">
      {ordered.map(({ f, idx }) => {
        const [cx, cy] = centroid(f.geometry);
        return (
          <g key={idx}>
            {f.kind === "dot" ? (
              <circle cx={cx * W} cy={cy * H} r={3 / zoomK} fill={isTree(f) ? "#388e3c" : "#7fae56"} stroke="rgba(10,18,8,.6)" strokeWidth={0.8 / zoomK} />
            ) : f.kind === "stroke" ? (
              <polyline
                points={toPoints(f.geometry)}
                fill="none"
                stroke={/road|street|drive/i.test(f.layer) ? "#d8d8c8" : isTree(f) ? "#4ea84f" : "#9db87c"}
                strokeWidth={1.4}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : (
              <polygon
                points={toPoints(f.geometry)}
                fill={f.kind === "boundary" ? "none" : f.kind === "road" ? "#33363a" : f.kind === "block" ? "none" : fillFor(f)}
                fillOpacity={0.95}
                stroke={f.kind === "boundary" ? "none" : f.kind === "road" ? "#24272a" : f.kind === "block" ? "#e8efe6" : "#24301c"}
                strokeOpacity={f.kind === "block" ? 0.55 : 1}
                strokeWidth={1}
                strokeDasharray={f.kind === "block" ? "6 4" : undefined}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </g>
        );
      })}
      {ordered.map(({ f, idx }) => {
        const [cx, cy] = centroid(f.geometry);
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const [x, y] of f.geometry) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
        const bw = (maxX - minX) * W, bh = (maxY - minY) * H;
        const am = f.kind === "amenity" ? amenityFor(`${f.layer} ${f.label ?? ""}`) : undefined;
        const AmIcon = am?.Icon;
        const hasLabel = Boolean(f.label && f.kind !== "boundary");

        if (f.kind === "road") {
          if (!hasLabel) return null;
          const vert = bh > bw * 1.8;
          const roadLen = vert ? bh : bw;
          const roadThick = vert ? bw : bh;
          const fs = Math.min(10 / zoomK, roadThick * 0.55, (roadLen * 0.85) / (f.label!.length * 0.6));
          if (fs * zoomK < 4) return null;
          return (
            <text
              key={`lbl-${idx}`}
              x={cx * W}
              y={cy * H + fs * 0.35}
              transform={vert ? `rotate(-90 ${cx * W} ${cy * H})` : undefined}
              textAnchor="middle"
              fontSize={fs}
              fontWeight={600}
              fontFamily="Arial, Helvetica, sans-serif"
              fill="#e8e8da"
              style={{ paintOrder: "stroke" }}
              stroke="rgba(10,18,8,.55)"
              strokeWidth={2 / zoomK}
            >
              {f.label}
            </text>
          );
        }

        // Wrap multi-word amenity labels onto at most 2 lines so they fit inside their box
        const words = hasLabel ? f.label!.trim().split(/\s+/) : [];
        let lines: string[] = [];
        if (words.length >= 2 && f.label!.length > 9) {
          let bestIdx = 1, bestDiff = Infinity;
          for (let i = 1; i < words.length; i++) {
            const a = words.slice(0, i).join(" ").length;
            const b = words.slice(i).join(" ").length;
            if (Math.abs(a - b) < bestDiff) { bestDiff = Math.abs(a - b); bestIdx = i; }
          }
          lines = [words.slice(0, bestIdx).join(" "), words.slice(bestIdx).join(" ")];
        } else if (hasLabel) {
          lines = [f.label!.trim()];
        }
        const maxLen = lines.reduce((m, l) => Math.max(m, l.length), 1);
        const fs = hasLabel
          ? Math.min(9.5 / zoomK, (bw * 0.88) / (maxLen * 0.62), (bh * (AmIcon ? 0.34 : 0.6)) / lines.length)
          : 0;
        const showText = hasLabel && fs * zoomK >= 4.2 && bh * zoomK >= 22;
        const iconR = AmIcon
          ? Math.min(10 / zoomK, Math.max(4.5 / zoomK, Math.min(bw, bh) * (showText ? 0.2 : 0.34)))
          : 0;
        const iconY = showText ? cy * H - fs * (lines.length * 0.55 + 0.35) : cy * H;

        if (!AmIcon && !showText) return null;
        return (
          <g key={`lbl-${idx}`}>
            {AmIcon && (
              <>
                <circle cx={cx * W} cy={iconY} r={iconR} fill="rgba(10,18,8,.55)" />
                <AmIcon x={cx * W - iconR * 0.72} y={iconY - iconR * 0.72} width={iconR * 1.44} height={iconR * 1.44} color="#ffffff" strokeWidth={1.8} aria-hidden />
              </>
            )}
            {showText && (
              <text
                x={cx * W}
                y={iconY + iconR + fs * 1.05}
                textAnchor="middle"
                fontSize={fs}
                fontWeight={600}
                fontFamily="Arial, Helvetica, sans-serif"
                fill="#ffffff"
                style={{ paintOrder: "stroke" }}
                stroke="rgba(10,18,8,.65)"
                strokeWidth={2 / zoomK}
              >
                {lines.map((ln, li) => (
                  <tspan key={li} x={cx * W} dy={li === 0 ? 0 : fs * 1.15}>{ln}</tspan>
                ))}
              </text>
            )}
          </g>
        );
      })}
      {phase !== "base" && ordered.map(({ f, idx }) => highlight.includes(idx) ? (
        <polygon key={`hl-${idx}`} points={toPoints(f.geometry)} fill="none" stroke="#ffffff" strokeWidth={3} strokeLinejoin="round" vectorEffect="non-scaling-stroke" className="pi-am-highlight" />
      ) : null)}
    </g>
  );
});

/* ───────────────────────────── details drawer pieces ───────────────────────────── */

const inr = (n: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);

function Badge({ status }: { status: PlotStatus }) {
  const m = STATUS_META[status];
  return <span className="pi-badge" data-slot="badge" style={{ background: m.color, color: m.text }}>{m.label}</span>;
}

function Row({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="pi-row">
      <dt>{label}</dt>
      <dd className={value ? "" : "pi-muted"}>{value ?? "Not set"}</dd>
    </div>
  );
}

const FACING_OPTIONS = ["North", "South", "East", "West", "North-East", "North-West", "South-East", "South-West"];
type PlotDetailsPatch = Pick<Plot, "blockName" | "areaSqft" | "facing" | "ratePerSqft" | "totalPrice">;
const numOrNull = (v: string) => {
  const n = Number(v.trim());
  return v.trim() !== "" && Number.isFinite(n) && n >= 0 ? n : null;
};

function PlotInfoSection({ plot, onSave }: { plot: Plot; onSave: (patch: PlotDetailsPatch) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [blockName, setBlockName] = useState(plot.blockName ?? "");
  const [area, setArea] = useState(plot.areaSqft != null ? String(plot.areaSqft) : "");
  const [facing, setFacing] = useState(plot.facing ?? "");
  const [rate, setRate] = useState(plot.ratePerSqft != null ? String(plot.ratePerSqft) : "");
  const [total, setTotal] = useState(plot.totalPrice != null ? String(plot.totalPrice) : "");
  const [manualTotal, setManualTotal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const baseId = useId();

  const startEdit = () => {
    setBlockName(plot.blockName ?? "");
    setArea(plot.areaSqft != null ? String(plot.areaSqft) : "");
    setFacing(plot.facing ?? "");
    setRate(plot.ratePerSqft != null ? String(plot.ratePerSqft) : "");
    setTotal(plot.totalPrice != null ? String(plot.totalPrice) : "");
    setManualTotal(false);
    setError(null);
    setEditing(true);
  };

  const syncTotal = (nextArea: string, nextRate: string) => {
    if (manualTotal) return;
    const a = numOrNull(nextArea);
    const r = numOrNull(nextRate);
    if (a != null && r != null) setTotal(String(Math.round(a * r)));
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSave({
        blockName: blockName.trim() || null,
        areaSqft: numOrNull(area),
        facing: facing.trim() || null,
        ratePerSqft: numOrNull(rate),
        totalPrice: numOrNull(total),
      });
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save plot details.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <div className="pi-h-row">
        <h3 className="pi-h">Plot information</h3>
        {!editing && (
          <button type="button" className="pi-edit-btn" onClick={startEdit}>Edit</button>
        )}
      </div>
      {editing ? (
        <form className="pi-info-form" onSubmit={save}>
          <div className="pi-info-grid">
            <label htmlFor={`${baseId}-block`}>Block</label>
            <input id={`${baseId}-block`} value={blockName} maxLength={24} onChange={(e) => setBlockName(e.target.value)} placeholder="e.g. A" />

            <label htmlFor={`${baseId}-area`}>Area (sq.ft.)</label>
            <input id={`${baseId}-area`} type="number" min="0" step="any" value={area} onChange={(e) => { setArea(e.target.value); syncTotal(e.target.value, rate); }} placeholder="e.g. 1200" />

            <label htmlFor={`${baseId}-facing`}>Facing</label>
            <select id={`${baseId}-facing`} value={facing} onChange={(e) => setFacing(e.target.value)}>
              <option value="">Not set</option>
              {FACING_OPTIONS.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>

            <label htmlFor={`${baseId}-rate`}>Rate (₹/sq.ft.)</label>
            <input id={`${baseId}-rate`} type="number" min="0" step="any" value={rate} onChange={(e) => { setRate(e.target.value); syncTotal(area, e.target.value); }} placeholder="e.g. 2500" />

            <label htmlFor={`${baseId}-total`}>Total price (₹)</label>
            <input id={`${baseId}-total`} type="number" min="0" step="any" value={total} onChange={(e) => { setManualTotal(true); setTotal(e.target.value); }} placeholder="Auto or custom" />
          </div>
          {error && <p role="alert" className="pi-error">{error}</p>}
          <div className="pi-info-actions">
            <button type="button" className="pi-opt" onClick={() => setEditing(false)} disabled={busy}>Cancel</button>
            <button type="submit" className="pi-primary" data-slot="button" data-variant="primary" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      ) : (
        <dl>
          <Row label="Plot number" value={plot.plotNumber} />
          <Row label="Block" value={plot.blockName} />
          <Row label="Area" value={plot.areaSqft == null ? null : `${plot.areaSqft.toLocaleString("en-IN")} sq.ft.`} />
          <Row label="Facing" value={plot.facing} />
          <Row label="Rate" value={plot.ratePerSqft == null ? null : `${inr(plot.ratePerSqft)}/sq.ft.`} />
          <Row label="Total price" value={plot.totalPrice == null ? null : inr(plot.totalPrice)} />
        </dl>
      )}
    </section>
  );
}

function StatusForm({ plot, onSubmit }: { plot: Plot; onSubmit: (s: PlotStatus, remarks: string) => Promise<void> }) {
  const [next, setNext] = useState<PlotStatus | null>(null);
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remarksId = useId();
  const options = ALLOWED[plot.status];
  if (options.length === 0) return <p className="pi-muted">{STATUS_META[plot.status].label} plots can’t be changed.</p>;

  const submit = async () => {
    if (!next || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(next, remarks);
      setNext(null);
      setRemarks("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update the status.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pi-form">
      <fieldset>
        <legend className="pi-h">Change status to</legend>
        <div className="pi-opts">
          {options.map((s) => {
            const m = STATUS_META[s];
            const on = next === s;
            return (
              <button key={s} type="button" aria-pressed={on} onClick={() => setNext(s)} className="pi-opt">
                {m.label}
              </button>
            );
          })}
        </div>
      </fieldset>
      <div>
        <label htmlFor={remarksId} className="pi-h">Remarks</label>
        <textarea id={remarksId} data-slot="textarea" maxLength={500} rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Optional note for the audit trail" />
      </div>
      {error && <p role="alert" className="pi-error">{error}</p>}
      <button type="button" className="pi-primary" data-slot="button" data-variant="primary" data-block disabled={!next || busy} onClick={submit}>
        {busy ? "Saving…" : "Update status"}
      </button>
    </div>
  );
}

/* ───────────────────────────── main component ───────────────────────────── */

interface Transform { k: number; x: number; y: number }
const clampTf = (t: Transform): Transform => {
  const k = Math.min(MAX_K, Math.max(MIN_K, t.k));
  const minX = Math.min(0, W - W * k), maxX = Math.max(0, W - W * k);
  const minY = Math.min(0, H - H * k), maxY = Math.max(0, H - H * k);
  return { k, x: Math.min(maxX, Math.max(minX, t.x)), y: Math.min(maxY, Math.max(minY, t.y)) };
};

/* ── Three.js extrusion of the selected plot, projected to sit exactly on the 2D SVG map.
   Oblique shear in the projection matrix: ground plane (z=0) maps 1:1 to SVG coords, height leans up-left. ── */
const EXTRUDE_H = 30; // SVG units

type ViewMode = "top" | "iso" | "side";
const VIEW_MODES: { id: ViewMode; label: string; sx: number; sy: number }[] = [
  { id: "top", label: "Top", sx: 0, sy: 0 },
  { id: "iso", label: "3D", sx: 24 / EXTRUDE_H, sy: 27 / EXTRUDE_H },
  { id: "side", label: "Side", sx: 0, sy: 34 / EXTRUDE_H },
];

function PlotExtrude({ plot, tf, view }: { plot: Plot; tf: Transform; view: ViewMode }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const apiRef = useRef<any>(null);
  const plotRef = useRef(plot);
  plotRef.current = plot;
  const progressRef = useRef(0);
  const rafRef = useRef(0);
  const sizeRef = useRef({ w: 0, h: 0 });

  const draw = useCallback(() => {
    const a = apiRef.current;
    const { w, h } = sizeRef.current;
    if (!a || !a.mesh || !w || !h) return;
    const { renderer, scene, camera, mesh } = a;
    renderer.setSize(w, h, false);
    const s = Math.min(w / W, h / H);
    const ox = (w - W * s) / 2, oy = (h - H * s) / 2;
    const xmin = ((0 - ox) / s - tf.x) / tf.k, xmax = ((w - ox) / s - tf.x) / tf.k;
    const ymin = ((0 - oy) / s - tf.y) / tf.k, ymax = ((h - oy) / s - tf.y) / tf.k;
    // Frustum shifted by shear*cameraDistance so the shear term (viewZ ≈ -1000) cancels at the ground plane.
    const vm = VIEW_MODES.find((v) => v.id === view) ?? VIEW_MODES[1];
    const sx = vm.sx, sy = vm.sy, D = 1000;
    camera.left = xmin - sx * D; camera.right = xmax - sx * D;
    camera.top = -ymin - sy * D; camera.bottom = -ymax - sy * D;
    camera.near = 1; camera.far = 3000;
    camera.updateProjectionMatrix();
    const e = camera.projectionMatrix.elements;
    e[8] = (2 / (xmax - xmin)) * sx;
    e[9] = (2 / (ymax - ymin)) * sy;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    mesh.scale.z = progressRef.current;
    renderer.render(scene, camera);
  }, [tf, view]);
  const drawRef = useRef(draw);
  drawRef.current = draw;

  const startRise = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      progressRef.current = 1;
      drawRef.current();
      return;
    }
    progressRef.current = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / 350);
      progressRef.current = 1 - Math.pow(1 - u, 3);
      drawRef.current();
      if (u < 1) rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
  }, []);

  const build = useCallback(() => {
    const a = apiRef.current;
    if (!a) return;
    const { THREE, scene } = a;
    const p = plotRef.current;
    if (a.mesh) { scene.remove(a.mesh); a.mesh.geometry.dispose(); }
    const shape = new THREE.Shape(p.geometry.map(([x, y]) => new THREE.Vector2(x * W, -y * H)));
    const geo = new THREE.ExtrudeGeometry(shape, { depth: EXTRUDE_H, bevelEnabled: false });
    const m = STATUS_META[p.status];
    const cap = new THREE.MeshBasicMaterial({ color: new THREE.Color(m.color).lerp(new THREE.Color("#ffffff"), 0.22), side: THREE.DoubleSide });
    const side = new THREE.MeshBasicMaterial({ color: new THREE.Color(m.color).lerp(new THREE.Color("#000000"), 0.28), side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, [cap, side]);
    mesh.position.z = 0; // geometry z 0..EXTRUDE_H must be in FRONT of the camera at z=1000
    mesh.frustumCulled = false;
    mesh.add(new THREE.LineSegments(
      new THREE.EdgesGeometry(geo, 10),
      new THREE.LineBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.9 }),
    ));
    scene.add(mesh);
    a.mesh = mesh;
    drawRef.current();
  }, []);

  useEffect(() => { build(); startRise(); }, [plot.id, plot.status, build, startRise]);
  useEffect(() => { draw(); }, [draw]);

  useEffect(() => {
    let alive = true;
    let ro: ResizeObserver | null = null;
    (async () => {
      const THREE = await import("three"); // lazy: three chunk loads only on first plot click
      if (!alive || !canvasRef.current?.parentElement) return;
      const renderer = new THREE.WebGLRenderer({ canvas: canvasRef.current, alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      const scene = new THREE.Scene();
      const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 3000);
      camera.position.set(0, 0, 1000);
      camera.lookAt(0, 0, 0);
      apiRef.current = { THREE, renderer, scene, camera, mesh: null };
      const parent = canvasRef.current.parentElement;
      const setSize = () => { sizeRef.current = { w: parent.clientWidth, h: parent.clientHeight }; drawRef.current(); };
      setSize();
      ro = new ResizeObserver(setSize);
      ro.observe(parent);
      build();
      startRise();
    })();
    return () => {
      alive = false;
      ro?.disconnect();
      cancelAnimationFrame(rafRef.current);
      const a = apiRef.current;
      if (a) {
        a.scene?.traverse((o: any) => { o.geometry?.dispose?.(); o.material?.dispose?.(); }); // eslint-disable-line @typescript-eslint/no-explicit-any
        a.renderer?.dispose?.();
        apiRef.current = null;
      }
    };
  }, [build, startRise]);

  return <canvas ref={canvasRef} className="pi-extrude" aria-hidden />;
}

export interface PlotInventoryProps {
  projectName?: string;
  /** CSS height of the component. Default fills the viewport. */
  height?: string;
}

export default function PlotInventory({ projectName = "Plotmart India", height = "100dvh" }: PlotInventoryProps) {
  const api = useRef<ReturnType<typeof createMockApi>>(null as never);
  if (!api.current) api.current = createMockApi();

  const [plotsById, setPlotsById] = useState<Record<number, Plot>>({});
  const [history, setHistory] = useState<Record<number, HistoryEntry[]>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [datasetName, setDatasetName] = useState<string | null>(null);
  const [layoutFeatures, setLayoutFeatures] = useState<LayoutFeature[]>([]);
  const [amenitiesOpen, setAmenitiesOpen] = useState(() => typeof window === "undefined" || window.innerWidth >= 640);
  const [activeAmenities, setActiveAmenities] = useState<number[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const searchId = useId();
  const searchListId = `${searchId}-list`;
  const [selected, setSelected] = useState<number | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("top");
  const [filter, setFilter] = useState<PlotStatus[]>([]);
  const [hover, setHover] = useState<{ id: number; x: number; y: number } | null>(null);
  const [query, setQuery] = useState("");
  const [suggestOpen, setSuggestOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.current.getPlots()
      .then((list) => {
        if (cancelled) return;
        setPlotsById(Object.fromEntries(list.map((p) => [p.id, p])));
        setLoading(false);
        void api.current.getDatasetName().then((n) => { if (!cancelled && n) setDatasetName(n); });
        void api.current.getLayout().then((l) => { if (!cancelled && l.length) setLayoutFeatures(l); });
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError(true);
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  const plots = useMemo(() => Object.values(plotsById), [plotsById]);
  const counts = useMemo(() => {
    const c: Record<PlotStatus, number> = { FREE: 0, BOOKED: 0, SOLD: 0, UPCOMING: 0, BLOCKED: 0 };
    plots.forEach((p) => c[p.status]++);
    return c;
  }, [plots]);

  /* ---- zoom & pan ---- */
  const svgRef = useRef<SVGSVGElement>(null);
  const [tf, setTfState] = useState<Transform>({ k: 1, x: 0, y: 0 });
  const tfRef = useRef(tf);
  const setTf = useCallback((t: Transform) => {
    const c = clampTf(t);
    tfRef.current = c;
    setTfState(c);
  }, []);
  const anim = useRef(0);
  useEffect(() => () => cancelAnimationFrame(anim.current), []);

  const animateTo = useCallback((target: Transform, ms: number) => {
    cancelAnimationFrame(anim.current);
    const from = tfRef.current;
    const to = clampTf(target);
    const t0 = performance.now();
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / ms);
      const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
      setTf({ k: from.k + (to.k - from.k) * e, x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e });
      if (u < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  }, [setTf]);

  const toView = (cx: number, cy: number) => {
    const svg = svgRef.current!;
    const m = svg.getScreenCTM()!.inverse();
    const pt = svg.createSVGPoint();
    pt.x = cx; pt.y = cy;
    const r = pt.matrixTransform(m);
    return { x: r.x, y: r.y };
  };
  const zoomAround = (px: number, py: number, factor: number): Transform => {
    const t = tfRef.current;
    const k = Math.min(MAX_K, Math.max(MIN_K, t.k * factor));
    return { k, x: px - ((px - t.x) * k) / t.k, y: py - ((py - t.y) * k) / t.k };
  };

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cancelAnimationFrame(anim.current);
      const p = toView(e.clientX, e.clientY);
      setTf(zoomAround(p.x, p.y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef({ moved: false, startX: 0, startY: 0, startPt: { x: 0, y: 0 }, startTf: tf, pinch: 0 });
  const onPointerDown = (e: React.PointerEvent) => {
    cancelAnimationFrame(anim.current);
    setHover(null);
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    drag.current = { moved: false, startX: e.clientX, startY: e.clientY, startPt: toView(e.clientX, e.clientY), startTf: tfRef.current, pinch: 0 };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!ptrs.current.has(e.pointerId)) return;
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...ptrs.current.values()];
    const d = drag.current;
    if (pts.length === 2) {
      // Capture only once a drag/pinch starts — capturing on pointerdown retargets the click
      // to the SVG, so the tapped plot's onClick (open drawer) would never fire.
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* already released */ }
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (d.pinch) {
        const mid = toView((pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2);
        setTf(zoomAround(mid.x, mid.y, dist / d.pinch));
      }
      d.pinch = dist;
      d.moved = true;
      return;
    }
    if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 4) d.moved = true;
    if (!d.moved) return;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* already released */ }
    const cur = toView(e.clientX, e.clientY);
    setTf({ k: d.startTf.k, x: d.startTf.x + (cur.x - d.startPt.x), y: d.startTf.y + (cur.y - d.startPt.y) });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    ptrs.current.delete(e.pointerId);
    drag.current.pinch = 0;
    if (ptrs.current.size === 1) {
      const [p] = [...ptrs.current.values()];
      drag.current = { ...drag.current, startX: p.x, startY: p.y, startTf: tfRef.current };
    }
  };

  const zoomBy = (f: number) => {
    const c = zoomAround(W / 2, H / 2, f);
    animateTo(c, 250);
  };
  const focusPlot = (id: number) => {
    const p = plotsById[id];
    if (!p) return;
    const [cx, cy] = bbox(p.geometry);
    const k = Math.max(5, tfRef.current.k);
    setSelected(id);
    animateTo({ k, x: W / 2 - cx * W * k, y: H / 2 - cy * H * k }, 650);
  };

  const focusAmenityGroup = (indices: number[]) => {
    const isSame = activeAmenities.length === indices.length && indices.every((v, i) => activeAmenities[i] === v);
    const next = isSame ? [] : indices;
    setActiveAmenities(next);
    if (next.length === 0) return;
    const pts = next.flatMap((i) => layoutFeatures[i]?.geometry ?? []);
    if (pts.length === 0) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of pts) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const span = Math.max(maxX - minX, maxY - minY);
    const k = next.length === 1 ? Math.max(4, tfRef.current.k) : Math.max(1, Math.min(4, 0.78 / (span || 0.25)));
    animateTo({ k, x: W / 2 - cx * W * k, y: H / 2 - cy * H * k }, 650);
  };

  /* ---- search ---- */
  const suggestions = useMemo(() => {
    const t = query.trim().toLowerCase();
    if (!t) return [];
    const ids = plots.map((p) => p.plotNumber);
    const exact = ids.filter((n) => n.toLowerCase() === t);
    return [...exact, ...ids.filter((n) => !exact.includes(n) && n.toLowerCase().includes(t))].slice(0, 6);
  }, [query, plots]);
  const goTo = (num: string) => {
    const p = plots.find((x) => x.plotNumber === num);
    if (p) { focusPlot(p.id); setQuery(num); setSuggestOpen(false); }
  };

  /* ---- selection, history, status change ---- */
  const select = useCallback((id: number) => { if (!drag.current.moved) setSelected(id); }, []);
  const onHover = useCallback(
    (id: number | null, e?: React.PointerEvent) => setHover(id !== null && e && !drag.current.moved ? { id, x: e.clientX, y: e.clientY } : null),
    [],
  );
  const loadHistory = useCallback(async (id: number) => {
    setHistoryError(false);
    try {
      const h = await api.current.getHistory(id);
      setHistory((s) => ({ ...s, [id]: h }));
    } catch {
      setHistoryError(true);
    }
  }, []);
  useEffect(() => { if (selected !== null) void loadHistory(selected); }, [selected, loadHistory]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSelected(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /* ---- DXF upload ---- */
  const onUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      setUploadError(null);
      if (/\.dwg$/i.test(file.name)) throw new Error("DWG is AutoCAD's native format and browsers can't read it directly. In AutoCAD run DXFOUT (or Save As → DXF ASCII), then upload the .dxf file.");
      let parsed: ReturnType<typeof parseDxfLayout>;
      try {
        parsed = parseDxfLayout(await file.text());
      } catch {
        throw new Error("Could not read this file as DXF. In CAD, use Save As → DXF (ASCII) and upload that file.");
      }
      if (parsed.plots.length === 0) throw new Error("No plots found in this DXF. Draw each plot as a closed polyline on a layer named PLOTS, or as lines forming closed rectangles, then export as DXF.");
      const { plots: list, layout } = await api.current.importDxf(parsed.plots, file.name, parsed.features);
      setPlotsById(Object.fromEntries(list.map((p) => [p.id, p])));
      setLayoutFeatures(layout);
      setActiveAmenities([]);
      setDatasetName(file.name);
      setSelected(null);
      setFilter([]);
      setQuery("");
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Could not import this DXF file.");
    }
  };

  const sel = selected !== null ? plotsById[selected] : undefined;
  const changeStatus = async (s: PlotStatus, remarks: string) => {
    if (!sel) return;
    let updated: Plot;
    try {
      updated = await api.current.updateStatus(sel.id, s, remarks, sel.rowVersion);
    } catch (e) {
      // Stale version: refresh so the form remounts with current status instead of 409-ing forever.
      if (e instanceof ApiError && e.status === 409) {
        const list = await api.current.getPlots().catch(() => null);
        if (list) setPlotsById(Object.fromEntries(list.map((p) => [p.id, p])));
      }
      throw e;
    }
    setPlotsById((m) => ({ ...m, [sel.id]: { ...m[sel.id], status: updated.status, rowVersion: updated.rowVersion } }));
    await loadHistory(sel.id);
  };
  const updateDetails = async (patch: PlotDetailsPatch) => {
    if (!sel) return;
    let updated: Plot;
    try {
      updated = await api.current.updateDetails(sel.id, patch, sel.rowVersion);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const list = await api.current.getPlots().catch(() => null);
        if (list) setPlotsById(Object.fromEntries(list.map((p) => [p.id, p])));
      }
      throw e;
    }
    setPlotsById((m) => ({ ...m, [sel.id]: updated }));
  };

  const amenityGroups = useMemo(() => {
    const groups = new Map<string, { label: string; am: ReturnType<typeof amenityFor>; indices: number[] }>();
    layoutFeatures.forEach((f, idx) => {
      if (f.kind !== "amenity") return;
      const am = amenityFor(`${f.layer} ${f.label ?? ""}`);
      const label = (f.label ?? am?.name ?? f.layer ?? "Amenity").trim();
      const key = label.toLowerCase();
      const existing = groups.get(key);
      if (existing) existing.indices.push(idx);
      else groups.set(key, { label, am, indices: [idx] });
    });
    return [...groups.values()];
  }, [layoutFeatures]);
  const tipPlot = hover ? plotsById[hover.id] : undefined;
  const flipX = hover ? typeof window !== "undefined" && hover.x > window.innerWidth - 190 : false;
  const flipY = hover ? typeof window !== "undefined" && hover.y > window.innerHeight - 90 : false;

  return (
    <div className="pi" style={{ height }}>
      <style>{CSS}</style>

      <header className="pi-header">
        <div className="pi-title">
          <h1>{projectName}</h1>
          <p>{datasetName ? `${datasetName} · saved in this browser` : "Interactive site map · prototype, local data"}</p>
          {uploadError && <p role="alert" className="pi-upload-error">{uploadError}</p>}
        </div>

        <label className="pi-upload">
          <Icon i={Upload} /> Upload file
          <input type="file" accept=".dxf,.dwg" onChange={onUpload} />
        </label>

        <div className="pi-search">
          <label className="pi-sr" htmlFor={searchId}>Search plot number</label>
          <span className="pi-search-icon" aria-hidden><Icon i={Search} /></span>
          <input id={searchId} data-slot="input" value={query} inputMode="numeric" autoComplete="off" placeholder="Find plot no." aria-expanded={suggestOpen} aria-haspopup="listbox" aria-controls={searchListId}
            onChange={(e) => { setQuery(e.target.value); setSuggestOpen(true); }}
            onFocus={() => setSuggestOpen(true)}
            onBlur={() => setTimeout(() => setSuggestOpen(false), 120)}
            onKeyDown={(e) => { if (e.key === "Enter" && suggestions[0]) goTo(suggestions[0]); if (e.key === "Escape") setSuggestOpen(false); }} />
          {suggestOpen && query.trim() !== "" && (
            <ul role="listbox" id={searchListId}>
              {suggestions.map((n) => (
                <li key={n}><button role="option" aria-selected={false} onMouseDown={(e) => e.preventDefault()} onClick={() => goTo(n)}>Plot {n}</button></li>
              ))}
              {suggestions.length === 0 && <li className="pi-none">No plot “{query.trim()}”</li>}
            </ul>
          )}
        </div>

        <div className="pi-chips" role="group" aria-label="Filter by status">
          {STATUS_ORDER.map((s) => {
            const m = STATUS_META[s];
            const on = filter.includes(s);
            return (
              <button key={s} aria-pressed={on} className="pi-chip" onClick={() => setFilter((f) => (f.includes(s) ? f.filter((x) => x !== s) : [...f, s]))}>
                <i style={{ background: m.color }} />
                {m.label}
                <b>{counts[s]}</b>
              </button>
            );
          })}
          {filter.length > 0 && <button className="pi-clear" onClick={() => setFilter([])}>Clear</button>}
        </div>

        <p className="pi-total"><b>{plots.length}</b> plots</p>
      </header>

      <main className="pi-main">
        <div className={`pi-stage${sel ? " pi-has-sel" : ""}${activeAmenities.length > 0 ? " pi-has-am" : ""}`}>
          {loading ? (
            <div className="pi-loading">Loading site map…</div>
          ) : loadError ? (
            <div className="pi-loading" role="alert">Could not load the site map. Reload the page to try again.</div>
          ) : (
            <>
              <Backdrop />
              <div className="pi-map-plane" data-view={viewMode}>
                <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" className="pi-svg" role="group" aria-label={`${projectName} site map`}
                  onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
                  onClick={(e) => { if (!drag.current.moved && !(e.target as Element).closest("[data-plot-id]")) { setSelected(null); setActiveAmenities([]); } }}>
                  <g transform={`translate(${tf.x} ${tf.y}) scale(${tf.k})`}>
                    <g className={activeAmenities.length > 0 ? "pi-blur-layer" : undefined}>
                      {layoutFeatures.length > 0
                        ? <LayoutLayer features={layoutFeatures} zoomK={tf.k} highlight={activeAmenities} phase={activeAmenities.length > 0 ? "base" : "all"} />
                        : (!datasetName && <MapBackground />)}
                      <PlotLayer plots={plots} filter={filter} zoomK={tf.k} onSelect={select} onHover={onHover} />
                      {!datasetName && <MapMarkers />}
                    </g>
                    {activeAmenities.length > 0 && layoutFeatures.length > 0 && (
                      <LayoutLayer features={layoutFeatures} zoomK={tf.k} highlight={activeAmenities} phase="highlight" />
                    )}
                  </g>
                </svg>

                {sel && <PlotExtrude plot={sel} tf={tf} view={viewMode} />}
              </div>

              <div className="pi-views" role="group" aria-label="Camera view">
                {VIEW_MODES.map((v) => (
                  <button key={v.id} type="button" aria-pressed={viewMode === v.id} onClick={() => setViewMode(v.id)}>
                    {v.label}
                  </button>
                ))}
              </div>

              <div className="pi-controls">
                <button data-slot="button" data-size="icon" onClick={() => zoomBy(1.6)} aria-label="Zoom in"><Icon i={Plus} /></button>
                <button data-slot="button" data-size="icon" onClick={() => zoomBy(1 / 1.6)} aria-label="Zoom out"><Icon i={Minus} /></button>
                <button data-slot="button" data-size="icon" onClick={() => animateTo({ k: 1, x: 0, y: 0 }, 400)} aria-label="Reset map position" title="Reset view"><Icon i={RotateCcw} /></button>
                <span>{Math.round(tf.k * 100)}%</span>
              </div>

              <Compass />

              {amenityGroups.length > 0 && (
                <div className="pi-amenities">
                  <button onClick={() => setAmenitiesOpen((o) => !o)} aria-expanded={amenitiesOpen}>AMENITIES <span aria-hidden>{amenitiesOpen ? "–" : "+"}</span></button>
                  {amenitiesOpen && (
                    <ol>
                      {amenityGroups.map(({ label, am, indices }, i) => {
                        const ItemIcon = am?.Icon ?? MapPin;
                        const active = activeAmenities.length === indices.length && indices.every((v, j) => activeAmenities[j] === v);
                        return (
                          <li key={label}>
                            <button type="button" className="pi-am-item" aria-pressed={active} onClick={() => focusAmenityGroup(indices)}>
                              <span className="pi-am-icon" style={{ color: `var(--ink-${(i % 8) + 1})` }}><ItemIcon size={16} strokeWidth={1.8} aria-hidden /></span>
                              <span>{label}</span>
                              {indices.length > 1 && <b className="pi-am-count">{indices.length}</b>}
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {sel && (
          <aside className="pi-drawer" aria-label={`Plot ${sel.plotNumber} details`}>
            <header>
              <div>
                <h2>Plot {sel.plotNumber}</h2>
                <Badge status={sel.status} />
              </div>
              <button onClick={() => setSelected(null)} aria-label="Close details"><Icon i={X} /></button>
            </header>
            <div className="pi-body">
              <PlotInfoSection key={`${sel.id}-${sel.rowVersion}`} plot={sel} onSave={updateDetails} />
              <section>
                <StatusForm key={`${sel.id}-${sel.rowVersion}`} plot={sel} onSubmit={changeStatus} />
              </section>
              <section>
                <h3 className="pi-h">Status history</h3>
                {historyError ? (
                  <p role="alert" className="pi-muted">Could not load history. Close and reopen this plot to retry.</p>
                ) : !history[sel.id] ? (
                  <p className="pi-muted">Loading history…</p>
                ) : history[sel.id].length === 0 ? (
                  <p className="pi-muted">No status changes yet.</p>
                ) : (
                  <ol className="pi-history">
                    {history[sel.id].map((h) => (
                      <li key={h.id}>
                        <strong>{h.oldStatus ? STATUS_META[h.oldStatus].label : "—"} → {STATUS_META[h.newStatus].label}</strong>
                        {h.remarks && <span>{h.remarks}</span>}
                        <small>{h.changedBy} · {new Date(h.changedAt).toLocaleString()}</small>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </div>
          </aside>
        )}
      </main>

      {hover && tipPlot && (
        <div role="tooltip" className="pi-tip" style={{ left: hover.x, top: hover.y, transform: `translate(${flipX ? "calc(-100% - 14px)" : "14px"}, ${flipY ? "calc(-100% - 14px)" : "14px"})` }}>
          <strong>Plot {tipPlot.plotNumber}</strong>
          <span><i style={{ background: STATUS_META[tipPlot.status].color }} />{STATUS_META[tipPlot.status].label}</span>
          {(tipPlot.blockName || tipPlot.areaSqft != null || tipPlot.facing || tipPlot.ratePerSqft != null || tipPlot.totalPrice != null) && (
            <dl className="pi-tip-meta">
              {tipPlot.blockName && <div><dt>Block</dt><dd>{tipPlot.blockName}</dd></div>}
              {tipPlot.areaSqft != null && <div><dt>Area</dt><dd>{tipPlot.areaSqft.toLocaleString("en-IN")} sq.ft.</dd></div>}
              {tipPlot.facing && <div><dt>Facing</dt><dd>{tipPlot.facing}</dd></div>}
              {tipPlot.ratePerSqft != null && <div><dt>Rate</dt><dd>{inr(tipPlot.ratePerSqft)}/sq.ft.</dd></div>}
              {tipPlot.totalPrice != null && <div><dt>Total</dt><dd>{inr(tipPlot.totalPrice)}</dd></div>}
            </dl>
          )}
        </div>
      )}
    </div>
  );
}

/* ───────────────────────────── styles (scoped to .pi) ───────────────────────────── */

const CSS = `
.pi{display:flex;flex-direction:column;background:var(--t-canvas);color:var(--t-ink);font-family:var(--t-font);font-size:var(--t-size);letter-spacing:var(--t-tracking);position:relative;overflow:hidden;box-sizing:border-box}
.pi *,.pi *::before,.pi *::after{box-sizing:border-box}
.pi button{font:inherit;color:inherit;cursor:pointer}
.pi-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.pi-muted{color:var(--t-muted);margin:0}
.pi-header{display:flex;flex-wrap:wrap;align-items:center;gap:8px 22px;padding:10px 16px;background:var(--ink-body);color:var(--ink-text);box-shadow:var(--ink-shell),var(--ink-drop);position:relative;z-index:20}
.pi-title h1{margin:0;font-size:16px;font-family:var(--t-head-font);font-weight:var(--t-head-weight)}
.pi-title p{margin:0;font-size:12px;color:color-mix(in oklab,var(--ink-text) 65%,transparent)}
.pi-upload{display:inline-flex;align-items:center;gap:8px;height:36px;padding:0 14px;border-radius:var(--t-ctl-radius);background:var(--ink-body);color:var(--ink-text);box-shadow:var(--ink-shell),var(--ink-drop);cursor:pointer;font-size:12px;font-weight:500;white-space:nowrap}
@media(hover:hover) and (pointer:fine){.pi-upload:hover{background:var(--ink-body-hi)}}
.pi-upload input{display:none}
.pi-upload-error{margin:4px 0 0;color:var(--t-bad);font-size:12px}
.pi-search-icon{position:absolute;left:10px;top:50%;translate:0 -50%;display:grid;place-items:center;color:color-mix(in oklab,var(--ink-text) 65%,transparent);pointer-events:none}
.pi-search{position:relative;flex:1 1 180px;min-width:140px;max-width:300px}
.pi .pi-search input{width:100%;height:36px;padding:0 12px 0 34px;border-radius:var(--t-ctl-radius);border:1px solid color-mix(in oklab,var(--ink-text) 25%,transparent);background:var(--ink-body-hi);color:var(--ink-text);font:inherit}
.pi .pi-search input::placeholder{color:color-mix(in oklab,var(--ink-text) 55%,transparent)}
.pi .pi-search input:focus{outline:none;border-color:var(--t-accent)}
.pi-search ul{position:absolute;z-index:40;top:100%;left:0;right:0;margin:4px 0 0;padding:4px;list-style:none;background:var(--ink-body);color:var(--ink-text);border-radius:var(--t-pop-radius);overflow:hidden;box-shadow:var(--ink-shell),var(--ink-drop);transform-origin:top left;transition:opacity 160ms cubic-bezier(.23,1,.32,1),transform 160ms cubic-bezier(.23,1,.32,1)}
@starting-style{.pi-search ul{opacity:0;transform:scale(.97) translateY(-2px)}}
.pi-search li button{display:block;width:100%;padding:6px 10px;text-align:left;background:none;border:0;border-radius:var(--t-item-radius)}
@media(hover:hover) and (pointer:fine){.pi-search li button:hover{background:var(--ink-body-hi)}}
.pi-none{padding:6px 10px;color:var(--t-bad)}
.pi-chips{display:flex;align-items:center;gap:6px;max-width:100%;overflow-x:auto;padding-bottom:2px;scrollbar-width:none}
.pi-chips::-webkit-scrollbar{display:none}
.pi-chip{flex:none;display:flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:var(--t-ctl-radius);white-space:nowrap;font-size:12px;font-weight:500;border:1px solid color-mix(in oklab,var(--ink-text) 16%,transparent);background:color-mix(in oklab,var(--ink-text) 6%,transparent);color:var(--ink-text)}
@media(hover:hover) and (pointer:fine){.pi-chip:hover{background:color-mix(in oklab,var(--ink-text) 12%,transparent)}}
.pi-chip[aria-pressed="true"]{background:var(--t-accent);color:var(--t-on-accent);border-color:transparent}
.pi-chip[aria-pressed="true"] b{opacity:1}
.pi-chip i{width:10px;height:10px;border-radius:50%}
.pi-chip b{font-weight:400;opacity:.7;font-variant-numeric:tabular-nums}
.pi-clear{background:none;border:0;color:color-mix(in oklab,var(--ink-text) 70%,transparent);font-size:12px;padding:0 6px}
.pi-total{margin:0 0 0 auto;color:color-mix(in oklab,var(--ink-text) 65%,transparent);display:none}
.pi-total b{font-size:18px;color:var(--ink-text)}
@media(min-width:640px){.pi-total{display:block}.pi-chips{flex-wrap:wrap;overflow:visible}}
.pi-main{flex:1;min-height:0;display:flex;position:relative}
.pi-stage{position:relative;flex:1;min-width:0;background:#33401a;overflow:hidden}
.pi-loading{display:grid;place-items:center;height:100%;color:var(--t-muted)}
.pi-backdrop{position:absolute;inset:0;width:100%;height:100%;transition:filter 260ms ease}
.pi-map-plane{position:absolute;inset:0;transform-origin:center center;transition:transform 350ms cubic-bezier(.32,.72,0,1)}
.pi-map-plane[data-view="iso"]{transform:perspective(1200px) rotateX(54deg) rotateZ(-42deg) scale(.82)}
.pi-map-plane[data-view="side"]{transform:perspective(950px) rotateX(56deg)}
.pi-svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible;touch-action:none;user-select:none;transition:filter 260ms ease}
.pi-stage.pi-has-sel .pi-backdrop,.pi-stage.pi-has-sel .pi-svg{filter:blur(4px) brightness(.85)}
.pi-stage.pi-has-am .pi-backdrop,.pi-blur-layer{filter:blur(4px) brightness(.8);transition:filter 260ms ease}
.pi-extrude{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5}
.pi-controls{position:absolute;top:12px;right:12px;z-index:10;display:flex;flex-direction:column;align-items:center;gap:6px;transition:right 260ms ease}
@media(min-width:768px){.pi-stage.pi-has-sel .pi-controls{right:calc(min(360px,92vw) + 12px)}.pi-stage.pi-has-sel .pi-views{right:calc(min(360px,92vw) + 56px)}}
.pi-views{position:absolute;top:12px;right:56px;z-index:10;display:inline-flex;gap:2px;padding:3px;border-radius:var(--t-ctl-radius);background:var(--ink-body);box-shadow:var(--ink-shell),var(--ink-drop);transition:right 260ms ease}
.pi-views button{height:30px;padding:0 10px;border:0;border-radius:calc(var(--t-ctl-radius) - 3px);background:none;color:color-mix(in oklab,var(--ink-text) 72%,transparent);font-size:12px;font-weight:500}
.pi-views button[aria-pressed="true"]{background:var(--ink-body-hi);color:var(--ink-text)}
@media(hover:hover) and (pointer:fine){.pi-views button:hover:not([aria-pressed="true"]){color:var(--ink-text)}}
.pi-controls button{width:36px;height:36px;display:grid;place-items:center;border-radius:var(--t-ctl-radius);border:0;background:var(--ink-body);color:var(--ink-text);box-shadow:var(--ink-shell),var(--ink-drop)}
@media(hover:hover) and (pointer:fine){.pi-controls button:hover{background:var(--ink-body-hi)}}
.pi-controls span{font-size:10px;padding:2px 6px;border-radius:4px;background:color-mix(in oklab,var(--ink-text) 20%,transparent);color:var(--t-canvas);font-variant-numeric:tabular-nums}
.pi-compass{position:absolute;left:12px;bottom:12px;width:96px;height:96px;pointer-events:none;filter:drop-shadow(0 1px 3px rgba(0,0,0,.5))}
.pi-amenities{position:absolute;right:12px;bottom:12px;z-index:10;width:min(232px,72vw);max-height:52%;display:flex;flex-direction:column;background:var(--ink-body);color:var(--ink-text);box-shadow:var(--ink-shell),var(--ink-drop);border-radius:var(--t-pop-radius);padding:8px}
.pi-amenities>button{display:flex;justify-content:space-between;gap:24px;width:100%;background:none;border:0;padding:4px 6px;font-weight:700;letter-spacing:.04em;font-size:12px;color:var(--ink-text)}
.pi-amenities ol{margin:4px 0 0;padding:0;list-style:none;overflow-y:auto;transform-origin:bottom right;transition:opacity 160ms cubic-bezier(.23,1,.32,1),transform 160ms cubic-bezier(.23,1,.32,1)}
@starting-style{.pi-amenities ol{opacity:0;transform:scale(.98)}}
.pi-amenities li{padding:0}
.pi-am-item{display:flex;align-items:center;gap:9px;width:100%;padding:6px;background:none;border:0;border-radius:var(--t-item-radius);color:inherit;text-align:left;font:inherit;font-size:12.5px}
.pi-am-item[aria-pressed="true"]{background:var(--t-hl);color:var(--t-hl-ink)}
.pi-am-count{margin-left:auto;font-size:11px;font-weight:500;opacity:.6;font-variant-numeric:tabular-nums}
@media(hover:hover) and (pointer:fine){.pi-am-item:hover{background:color-mix(in oklab,var(--ink-text) 10%,transparent)}}
.pi-am-highlight{filter:drop-shadow(0 0 3px rgba(255,255,255,.9));animation:pi-pulse 1.6s ease-in-out infinite}
.pi-am-icon{display:grid;place-items:center;flex:none}
.pi-selected{filter:drop-shadow(0 0 3px rgba(255,255,255,.9));animation:pi-pulse 1.6s ease-in-out infinite}
@keyframes pi-pulse{50%{stroke-opacity:.55}}
@media(prefers-reduced-motion:reduce){.pi-selected{animation:none}}
.pi .marker circle{fill:#1d2a22;stroke:#e8efe6;stroke-width:1.2}
.pi .marker text{fill:#fff;font:700 10px Arial;text-anchor:middle;pointer-events:none}
.pi .lake{fill:#0d3550;font:700 7px Arial;text-anchor:middle;letter-spacing:.8px;pointer-events:none}
.pi .cn{fill:#6ec1f2;font:700 15px Arial;text-anchor:middle}
.pi .cd{fill:#fff;font:700 12px Arial;text-anchor:middle}
.pi .cs{fill:#dfe6da;font:600 7px Arial;text-anchor:middle}
.pi-tip{position:fixed;z-index:60;pointer-events:none;white-space:nowrap;padding:6px 12px;border-radius:var(--t-ctl-radius);background:var(--ink-body);box-shadow:var(--ink-shell),var(--ink-drop);color:var(--ink-text);font-size:12px}
.pi-tip strong{display:block;font-size:13px}
.pi-tip span{display:flex;align-items:center;gap:6px;color:color-mix(in oklab,var(--ink-text) 80%,transparent)}
.pi-tip i{width:8px;height:8px;border-radius:50%}
.pi-tip-meta{margin:6px 0 0;padding:6px 0 0;border-top:1px solid color-mix(in oklab,var(--ink-text) 14%,transparent);display:flex;flex-direction:column;gap:2px;font-size:11px}
.pi-tip-meta>div{display:flex;justify-content:space-between;gap:14px}
.pi-tip-meta dt{color:color-mix(in oklab,var(--ink-text) 60%,transparent)}
.pi-tip-meta dd{margin:0;font-weight:500;color:var(--ink-text)}
.pi-drawer{display:flex;flex-direction:column;background:var(--t-surface);color:var(--t-ink);z-index:30;position:fixed;left:0;right:0;bottom:0;max-height:55vh;border-radius:var(--t-radius) var(--t-radius) 0 0;border-top:1px solid var(--t-line);box-shadow:var(--t-popup-shadow);transition:transform 350ms cubic-bezier(.32,.72,0,1),opacity 200ms ease-out}
@starting-style{.pi-drawer{transform:translateY(100%);opacity:.4}}
@media(min-width:768px){@starting-style{.pi-drawer{transform:translateX(100%);opacity:.4}}}
@media(min-width:768px){.pi-drawer{position:absolute;top:0;right:0;bottom:0;width:min(360px,92vw);max-height:none;border-radius:0;border-top:0;border-left:1px solid var(--t-line);box-shadow:var(--t-popup-shadow)}}
.pi-drawer>header{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:16px 20px;border-bottom:1px solid var(--t-line)}
.pi-drawer h2{margin:0 0 6px;font-size:20px;font-family:var(--t-head-font);font-weight:var(--t-head-weight);color:var(--t-ink)}
.pi-drawer>header>button{width:36px;height:36px;display:grid;place-items:center;border-radius:var(--t-ctl-radius);border:0;background:none;color:var(--t-muted)}
@media(hover:hover) and (pointer:fine){.pi-drawer>header>button:hover{background:var(--t-well);color:var(--t-ink)}}
.pi-body{flex:1;overflow-y:auto;padding:16px 20px;display:flex;flex-direction:column;gap:24px}
.pi-h{display:block;margin:0 0 6px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--t-muted)}
.pi-h-row{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}
.pi-h-row .pi-h{margin:0}
.pi-edit-btn{background:none;border:1px solid var(--t-line);border-radius:var(--t-ctl-radius);padding:3px 10px;font-size:12px;font-weight:500;color:var(--t-ink)}
@media(hover:hover) and (pointer:fine){.pi-edit-btn:hover{background:var(--t-well)}}
.pi-info-form{display:flex;flex-direction:column;gap:12px}
.pi-info-grid{display:grid;grid-template-columns:1fr 1fr;align-items:center;gap:8px 10px}
.pi-info-grid label{color:var(--t-muted);font-size:13px}
.pi-info-grid input,.pi-info-grid select{width:100%;height:34px;padding:0 10px;border-radius:var(--t-ctl-radius);border:1px solid var(--t-line);background:var(--t-well);color:var(--t-ink);font:inherit}
.pi-info-grid input:focus,.pi-info-grid select:focus{outline:none;border-color:var(--t-accent)}
.pi-info-actions{display:flex;justify-content:flex-end;gap:8px}
.pi-info-actions .pi-primary{padding:0 16px}
.pi-badge{display:inline-block;padding:2px 10px;border-radius:999px;font-size:12px;font-weight:600}
.pi-body dl{margin:0}
.pi-row{display:flex;justify-content:space-between;gap:16px;padding:8px 0;border-bottom:1px solid var(--t-line)}
.pi-row:last-child{border:0}
.pi-row dt{color:var(--t-muted)}
.pi-row dd{margin:0;font-weight:500}
.pi-row dd.pi-muted{font-weight:400}
.pi-form{display:flex;flex-direction:column;gap:12px}
.pi-form fieldset{margin:0;padding:0;border:0}
.pi-opts{display:flex;flex-wrap:wrap;gap:8px}
.pi-opt{min-height:36px;padding:6px 12px;border-radius:var(--t-ctl-radius);font-size:14px;font-weight:500;background:var(--t-surface);color:var(--t-ink);border:0;box-shadow:var(--t-field-edge)}
.pi-opt[aria-pressed="true"]{background:var(--t-accent);color:var(--t-on-accent)}
.pi-form textarea{width:100%;resize:none;padding:8px 12px;border-radius:var(--t-ctl-radius);border:1px solid var(--t-line);background:var(--t-surface);color:var(--t-ink);font:inherit}
.pi-error{margin:0;padding:8px 12px;border-radius:var(--t-ctl-radius);background:color-mix(in oklab,var(--t-bad) 14%,transparent);color:var(--t-bad)}
.pi-primary{height:var(--t-control);border:0;border-radius:var(--t-ctl-radius);background:var(--t-accent);color:var(--t-on-accent);font-weight:500}
@media(hover:hover) and (pointer:fine){.pi-primary:hover:not(:disabled){background:color-mix(in oklab,var(--t-accent) 88%,var(--t-on-accent))}}
.pi-primary:disabled{opacity:.4;cursor:not-allowed}
.pi-history{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:10px}
.pi-history li{display:flex;flex-direction:column;padding:8px 12px;border-radius:var(--t-ctl-radius);background:var(--t-well);border:1px solid var(--t-line)}
.pi-history span{color:var(--t-muted)}
.pi-history small{margin-top:2px;color:var(--t-muted)}
.pi button:focus-visible,.pi [role=button]:focus-visible{outline:2px solid var(--t-accent);outline-offset:1px}
.pi [data-plot-id]:focus,.pi [data-plot-id]:focus-visible{outline:none}
.pi-chip,.pi-opt,.pi-clear,.pi-drawer>header>button,.pi-upload{transition:transform 160ms cubic-bezier(.23,1,.32,1),background-color 160ms ease}
.pi-chip:active:not(:disabled),.pi-opt:active,.pi-clear:active,.pi-drawer>header>button:active,.pi-upload:active{transform:scale(.97)}
@keyframes pi-rise{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.pi-history li{animation:pi-rise 260ms cubic-bezier(.23,1,.32,1) both}
.pi-history li:nth-child(2){animation-delay:40ms}
.pi-history li:nth-child(3){animation-delay:80ms}
.pi-history li:nth-child(4){animation-delay:120ms}
.pi-history li:nth-child(5){animation-delay:160ms}
.pi-history li:nth-child(6){animation-delay:200ms}
@media(prefers-reduced-motion:reduce){.pi-drawer,.pi-search ul{transition:none}.pi-history li{animation:none}}
`;
