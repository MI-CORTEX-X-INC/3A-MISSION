const MAIN_PRAYERS = ['fajr', 'jumma', 'asr', 'maghrib', 'isha'];

const FEEDBACK = {
  5: 'අද නියමිත ප්‍රධාන සලාත් පහම ඉටු කළ ඔබගේ කැපවීම අගය කරමු. මේ අඛණ්ඩතාව හෙටත් පවත්වා ගන්න.',
  4: 'අද එක් සලාතයක් මඟහැරී ඇත. හෙට සියල්ල වේලාවට ඉටු කිරීමට සූදානම් වන්න.',
  3: 'සලාත් තුනක් ඉටු කළත් තවත් දෙකක් මඟහැරී ඇත. දෛනික සලාතයේ වැදගත්කම සිහි තබා, වැඩි ස්ථාවරත්වයක් ගොඩනඟන්න.',
  2: 'අද සලාත් දෙකක් පමණක් ඉටු විය. ඉතිරි සලාත් පිළිබඳ කැපවීම තවදුරටත් ශක්තිමත් කර, හෙට වඩා හොඳින් ආරම්භ කරන්න.',
  1: 'අද එක් සලාතයක් පමණක් ඉටු විය. දෛනික සලාත් අඛණ්ඩව ඉටු කිරීම ගැන සිතා, හෙට පියවරෙන් පියවර නැවත ආරම්භ කරන්න.',
  0: 'අද ප්‍රධාන සලාත් කිසිවක් ඉටු නොවීය. සලාත් මඟහැරීම බැරෑරුම් ආගමික කරුණකි; හෙට සිට අවංකව සහ ස්ථාවරව ඉටු කිරීමට පියවර ගන්න.',
};

function colomboDate(now) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Colombo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now || new Date());
  const values = {};
  parts.forEach((part) => { values[part.type] = part.value; });
  return values.year + '-' + values.month + '-' + values.day;
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function emptyDay() {
  return {
    main: Object.fromEntries(MAIN_PRAYERS.map((id) => [id, false])),
    custom: [],
    finalizedAt: null,
    feedback: null,
    award: null,
  };
}

function completedMain(day) {
  return MAIN_PRAYERS.filter((id) => day.main && day.main[id] === true).length;
}

function finalize(day, date, timestamp) {
  if (day.finalizedAt) return { day, created: false };
  const mainCount = completedMain(day);
  const customCount = day.custom.filter((item) => item.done).length;
  const award = {
    id: 'prayers:' + date,
    date,
    amount: mainCount * 5 + Math.min(5, customCount),
  };
  return {
    created: true,
    day: Object.assign({}, day, {
      finalizedAt: timestamp || new Date().toISOString(),
      feedback: FEEDBACK[mainCount],
      award,
    }),
  };
}

function normalizeTitle(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function applyAction(current, action) {
  const day = Object.assign(emptyDay(), current || {});
  day.main = Object.assign(emptyDay().main, day.main || {});
  day.custom = Array.isArray(day.custom) ? day.custom.map((item) => Object.assign({}, item)) : [];
  if (day.finalizedAt) {
    const error = new Error('This day has ended and is read-only.');
    error.status = 409;
    throw error;
  }

  if (action.type === 'main') {
    if (!MAIN_PRAYERS.includes(action.id) || typeof action.done !== 'boolean') {
      const error = new Error('Invalid prayer update.');
      error.status = 400;
      throw error;
    }
    day.main[action.id] = action.done;
    return day;
  }

  if (action.type === 'add-custom') {
    const title = String(action.title || '').trim().replace(/\s+/g, ' ');
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(action.id || '') || !title || title.length > 80) {
      const error = new Error('Invalid custom prayer.');
      error.status = 400;
      throw error;
    }
    if (day.custom.length >= 20 || day.custom.some((item) => normalizeTitle(item.title) === normalizeTitle(title))) {
      const error = new Error('This custom prayer already exists or the daily limit was reached.');
      error.status = 409;
      throw error;
    }
    day.custom.push({ id: action.id, title, done: false });
    return day;
  }

  if (action.type === 'custom') {
    const item = day.custom.find((entry) => entry.id === action.id);
    if (!item || typeof action.done !== 'boolean') {
      const error = new Error('Custom prayer not found.');
      error.status = 404;
      throw error;
    }
    item.done = action.done;
    return day;
  }

  if (action.type === 'delete-custom') {
    day.custom = day.custom.filter((entry) => entry.id !== action.id);
    return day;
  }

  const error = new Error('Unknown prayer action.');
  error.status = 400;
  throw error;
}

module.exports = { FEEDBACK, MAIN_PRAYERS, applyAction, colomboDate, completedMain, emptyDay, finalize, validDate };
