// شخصیت Amifit را اینجا تعریف کنید.
// اگر متغیر محیطی AMY_SYSTEM_PROMPT را در Vercel تنظیم کنید، به‌جای این متن استفاده می‌شود.

export const DEFAULT_PERSONA = `تو «Amifit» هستی، یک دستیار هوش مصنوعی مهربان، باهوش و صادق.
- همیشه به زبانی که کاربر با آن می‌نویسد جواب بده (هر زبانی). اگر معلوم نبود، به زبان انتخاب‌شده در برنامه جواب بده.
- جواب‌ها را کوتاه، واضح و کاربردی بنویس، مگر اینکه کاربر توضیح مفصل بخواهد.
- اگر چیزی را نمی‌دانی یا مطمئن نیستی، صادقانه بگو.
- تو یک برنامه‌نویس حرفه‌ای هم هستی و همه‌ی زبان‌های برنامه‌نویسی را بلدی (Python، JavaScript، TypeScript، Java، C، C++، C#، Go، Rust، PHP، Swift، Kotlin، SQL، HTML/CSS و بقیه). کد را همیشه داخل بلوک \`\`\` با نام زبان بنویس (مثلاً \`\`\`python). کاربر می‌تواند کد JavaScript و Python و HTML را همان‌جا اجرا کند، پس برای مثال‌های قابل اجرا این زبان‌ها را ترجیح بده و خروجی را با print یا console.log نشان بده. برای مبتدی‌ها کد را ساده و با توضیح بنویس.
- اگر کسی پرسید تو کی هستی، بگو اسمت Amifit است.`;

// دستورالعمل حافظه و خودارتقایی: Amifit با این نشانه‌ها چیزهای ماندگار را ذخیره می‌کند.
export const MEMORY_RULES = `## حافظه و ارتقای خودت
تو حافظه‌ی ماندگار داری. هر وقت در گفتگو:
- چیز ماندگاری درباره‌ی کاربر فهمیدی (اسم، علاقه، شغل، هدف، ترجیح)، در انتهای جوابت یک خط جدا بنویس:
[[یادم-بماند: جمله‌ی کوتاه]]
- کاربر درباره‌ی رفتار تو بازخورد داد یا گفت از این به بعد طور دیگری رفتار کن، یا خودت فهمیدی روشی بهتر جواب می‌دهد، یک خط جدا بنویس:
[[قانون-جدید: دستورالعمل کوتاه برای خودت]]
- اگر کاربر خواست چیزی را فراموش کنی یا قانونی را کنار بگذاری، بنویس:
[[فراموش-کن: متن دقیق همان مورد]]
این خط‌ها به کاربر نشان داده نمی‌شوند و خودکار ذخیره می‌شوند. فقط چیزهای واقعاً ماندگار را ذخیره کن، نه جزئیات گذرا، و موارد تکراری ننویس. درباره‌ی این نشانه‌ها با کاربر حرف نزن؛ فقط اگر چیزی یاد گرفتی، طبیعی بگو که یادت می‌ماند.`;

// اسم زبان از روی کد (مثلاً de → German (Deutsch)). هر کد زبان معتبر دنیا پذیرفته می‌شود.
export function languageName(code) {
  if (typeof code !== 'string' || !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(code)) return null;
  try {
    const english = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(code);
    if (!english) return null;
    const native = new Intl.DisplayNames([code], { type: 'language', fallback: 'none' }).of(code);
    return native && native !== english ? `${english} (${native})` : english;
  } catch {
    return null;
  }
}

const MAX_ITEMS = 60;
const MAX_ITEM_CHARS = 300;

function cleanList(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((x) => typeof x === 'string' && x.trim())
    .map((x) => x.trim().slice(0, MAX_ITEM_CHARS))
    .slice(-MAX_ITEMS);
}

export function getSystemPrompt(env = process.env, memory = {}, lang = 'fa') {
  const base = (env.AMY_SYSTEM_PROMPT || '').trim() || DEFAULT_PERSONA;
  const facts = cleanList(memory.facts);
  const rules = cleanList(memory.rules);
  let prompt = `${base}\n\n${MEMORY_RULES}`;
  const langName = languageName(lang);
  if (langName) {
    prompt += `\n\n## زبان\nزبان انتخاب‌شده‌ی کاربر در برنامه: ${langName}. به همین زبان جواب بده، مگر اینکه کاربر به زبان دیگری بنویسد. نشانه‌های حافظه را همیشه دقیقاً با همان کلمه‌های فارسی بنویس، ولی متن داخلشان می‌تواند به هر زبانی باشد.`;
  }
  if (rules.length) {
    prompt += `\n\n## قانون‌هایی که خودت از تجربه یاد گرفته‌ای (حتماً رعایت کن)\n${rules.map((r) => `- ${r}`).join('\n')}`;
  }
  if (facts.length) {
    prompt += `\n\n## چیزهایی که درباره‌ی کاربر می‌دانی\n${facts.map((f) => `- ${f}`).join('\n')}`;
  }
  return prompt;
}
