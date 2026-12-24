// Sines and the like that come out the same everywhere, to the last digit.
//
// JavaScript lets each browser round Math.sin and its friends in its own way. Every
// planet multiplies a difference like that, so after a few of them the server could
// see a miss where the player saw a catch. Adding, multiplying, dividing and square
// roots are exact by the rules of the language, so these are made of nothing else.
// The numbers are from fdlibm, by Sun Microsystems, which gave them away freely.

const HALF_PI = 1.57079632673412561417;
const HALF_PI_REST = 6.07710050650619224932e-11;

const sine = (x) => {
  const z = x * x;
  const r = 8.33333333332248946124e-3 + z * (-1.98412698298579493134e-4 + z * (2.75573137070700676789e-6 + z * (-2.50507602534068634195e-8 + z * 1.58969099521155010221e-10)));
  return x + z * x * (-1.66666666666666324348e-1 + z * r);
};

const cosine = (x) => {
  const z = x * x;
  const r = 4.16666666666666019037e-2 + z * (-1.38888888888741095749e-3 + z * (2.48015872894767294178e-5 + z * (-2.75573143513906633035e-7 + z * (2.0875723212981748279e-9 + z * -1.13596475577881948265e-11))));
  return 1 - (0.5 * z - z * z * r);
};

// `shift` is how many quarter turns to add: one makes a sine into a cosine.
function turn(x, shift) {
  const k = Math.round(x / (Math.PI / 2));
  const r = x - k * HALF_PI - k * HALF_PI_REST;
  const quarter = (((k + shift) % 4) + 4) % 4;
  const value = quarter % 2 ? cosine(r) : sine(r);
  return quarter > 1 ? -value : value;
}

export const sin = (x) => turn(x, 0);
export const cos = (x) => turn(x, 1);

export function atan(x) {
  const a = Math.abs(x);
  let [t, high, low] = [a, 0, 0];
  if (a >= 2.4375) [t, high, low] = [-1 / a, 1.570796326794896558, 6.12323399573676603587e-17];
  else if (a >= 1.1875) [t, high, low] = [(a - 1.5) / (1 + 1.5 * a), 9.82793723247329054082e-1, 1.39033110312309984516e-17];
  else if (a >= 0.6875) [t, high, low] = [(a - 1) / (a + 1), 7.85398163397448278999e-1, 3.06161699786838301793e-17];
  else if (a >= 0.4375) [t, high, low] = [(2 * a - 1) / (2 + a), 4.63647609000806093515e-1, 2.26987774529616870924e-17];
  const z = t * t;
  const w = z * z;
  const odd = z * (3.33333333333329318027e-1 + w * (1.42857142725034663711e-1 + w * (9.09088713343650656196e-2 + w * (6.66107313738753120669e-2 + w * (4.97687799461593236017e-2 + w * 1.62858201153657823623e-2)))));
  const even = w * (-1.99999999998764832476e-1 + w * (-1.1111110405462355788e-1 + w * (-7.69187620504482999495e-2 + w * (-5.83357013379057348645e-2 + w * -3.6531572744216915527e-2))));
  const value = high - (t * (odd + even) - low - t);
  return x < 0 ? -value : value;
}

export function atan2(y, x) {
  if (x > 0) return atan(y / x);
  if (x < 0) return y < 0 ? atan(y / x) - Math.PI : atan(y / x) + Math.PI;
  return y > 0 ? Math.PI / 2 : y < 0 ? -Math.PI / 2 : 0;
}

export function exp(x) {
  const k = Math.round(x / Math.LN2);
  const high = x - k * 6.9314718036912381649e-1;
  const low = k * 1.90821492927058770002e-10;
  const r = high - low;
  const t = r * r;
  const c = r - t * (1.66666666666666019037e-1 + t * (-2.77777777770155933842e-3 + t * (6.61375632143793436117e-5 + t * (-1.6533902205465251539e-6 + t * 4.13813679705723846039e-8))));
  let value = 1 - (low - (r * c) / (2 - c) - high);
  for (let i = 0; i < k; i++) value *= 2;
  for (let i = 0; i > k; i--) value /= 2;
  return value;
}

export const hypot = (x, y) => Math.sqrt(x * x + y * y);
