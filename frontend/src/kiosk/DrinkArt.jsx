// Illustrated boba cup for a kiosk tile. The menu has no photos, so each drink gets a cup
// whose tea color comes from its name (taro is purple, matcha green, mango gold...).

import { flavorColor } from './drinkColors';

const OUTLINE = { stroke: '#1f1d1b', strokeOpacity: 0.25, strokeWidth: 1.5 };

function WaterArt() {
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false" className="drink-art">
      <rect x="50" y="8" width="20" height="10" rx="2" fill="#3b82c4" {...OUTLINE} />
      <path d="M52 18 L68 18 L70 30 Q84 36 84 50 L84 108 Q84 114 78 114 L42 114 Q36 114 36 108 L36 50 Q36 36 50 30 Z"
        fill="#dbeefb" {...OUTLINE} />
      <path d="M38 56 L82 56 L82 108 Q82 112 78 112 L42 112 Q38 112 38 108 Z" fill="#9fd0f2" fillOpacity="0.8" />
      <rect x="36" y="66" width="48" height="22" fill="#3b82c4" />
      <path d="M44 40 L48 40 L48 104 L44 104 Z" fill="#ffffff" fillOpacity="0.6" />
    </svg>
  );
}

function FoodArt({ color }) {
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false" className="drink-art">
      <ellipse cx="60" cy="96" rx="48" ry="12" fill="#ffffff" {...OUTLINE} />
      <path d="M22 88 Q24 48 60 44 Q96 48 98 88 Q60 98 22 88 Z" fill={color} {...OUTLINE} />
      <path d="M36 70 Q48 60 60 68 M60 68 Q72 58 84 70" fill="none" stroke="#ffffff" strokeOpacity="0.55" strokeWidth="3" strokeLinecap="round" />
      <path d="M34 82 Q60 90 86 82" fill="none" stroke="#1f1d1b" strokeOpacity="0.15" strokeWidth="2" />
    </svg>
  );
}

const PEARLS = [[40, 103], [50, 106], [60, 103], [70, 106], [80, 103], [45, 97], [56, 98], [66, 97], [76, 98]];

export default function DrinkArt({ item }) {
  const color = flavorColor(item.name);
  if (item.category === 'Water') return <WaterArt />;
  if (item.category === 'Food') return <FoodArt color={color} />;
  // Clear and fruit teas look translucent; milk teas and slushes are opaque.
  const clear = /fruit|clear/i.test(item.category);
  const slush = /slush/i.test(item.category);
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false" className="drink-art">
      {/* straw */}
      <rect x="66" y="6" width="7" height="40" rx="2" transform="rotate(12 69 26)" fill="#1f1d1b" opacity="0.85" />
      {/* lid dome */}
      <path d="M30 34 Q60 14 90 34 Z" fill="#ffffff" stroke="#1f1d1b" strokeOpacity="0.25" strokeWidth="1.5" />
      <rect x="27" y="33" width="66" height="6" rx="3" fill="#ffffff" stroke="#1f1d1b" strokeOpacity="0.25" strokeWidth="1.5" />
      {/* cup */}
      <path d="M31 40 L89 40 L82 112 Q60 116 38 112 Z" fill="#ffffff" fillOpacity="0.75" stroke="#1f1d1b" strokeOpacity="0.25" strokeWidth="1.5" />
      {/* drink */}
      <path d="M33 50 L87 50 L82 110 Q60 114 38 110 Z" fill={color} fillOpacity={clear ? 0.7 : 1} />
      {slush && <path d="M33 50 L87 50 L86 58 Q60 64 34 58 Z" fill="#ffffff" fillOpacity="0.55" />}
      {/* boba pearls */}
      {PEARLS.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="4.2" fill="#2b1f1a" />)}
      {/* highlight */}
      <path d="M38 46 L42 46 L44 104 L41 104 Z" fill="#ffffff" fillOpacity="0.45" />
    </svg>
  );
}
