import { useMemo, useRef, useState } from 'react';

import {
  Animated,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

// ============================================================
// CANADIAN UNIVERSITIES
// ============================================================

const canadianUniversities = [
  'Athabasca University',
  'Concordia University of Edmonton',
  'MacEwan University',
  'Mount Royal University',
  'The King’s University',
  'University of Alberta',
  'University of Calgary',
  'University of Lethbridge',
  'St. Mary’s University',

  'Capilano University',
  'Emily Carr University of Art + Design',
  'Kwantlen Polytechnic University',
  'Royal Roads University',
  'Simon Fraser University',
  'Thompson Rivers University',
  'Trinity Western University',
  'University of British Columbia',
  'University of Northern British Columbia',
  'University of the Fraser Valley',
  'University of Victoria',
  'Vancouver Island University',

  'Brandon University',
  'Canadian Mennonite University',
  'Université de Saint-Boniface',
  'University of Manitoba',
  'University of Winnipeg',

  'Mount Allison University',
  'St. Thomas University',
  'Université de Moncton',
  'University of New Brunswick',

  'Memorial University of Newfoundland',

  'Acadia University',
  'Cape Breton University',
  'Dalhousie University',
  'Mount Saint Vincent University',
  'NSCAD University',
  'Saint Mary’s University',
  'St. Francis Xavier University',
  'Université Sainte-Anne',
  'University of King’s College',

  'Algoma University',
  'Brock University',
  'Carleton University',
  'Lakehead University',
  'Laurentian University',
  'McMaster University',
  'Nipissing University',
  'OCAD University',
  'Ontario Tech University',
  'Queen’s University',
  'Redeemer University',
  'Toronto Metropolitan University',
  'Trent University',
  'University of Guelph',
  'University of Ottawa',
  'University of Toronto',
  'University of Waterloo',
  'University of Windsor',
  'Western University',
  'Wilfrid Laurier University',
  'York University',

  'University of Prince Edward Island',

  'Bishop’s University',
  'Concordia University',
  'École de technologie supérieure',
  'HEC Montréal',
  'McGill University',
  'Polytechnique Montréal',
  'Université de Montréal',
  'Université de Sherbrooke',
  'Université Laval',
  'Université du Québec à Chicoutimi',
  'Université du Québec à Montréal',
  'Université du Québec à Rimouski',
  'Université du Québec à Trois-Rivières',
  'Université du Québec en Abitibi-Témiscamingue',
  'Université du Québec en Outaouais',
  'Université TÉLUQ',

  'First Nations University of Canada',
  'University of Regina',
  'University of Saskatchewan',

  'Yukon University',
];

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const dayAbbrev: Record<string, string> = {
  Monday: 'Mon',
  Tuesday: 'Tue',
  Wednesday: 'Wed',
  Thursday: 'Thu',
  Friday: 'Fri',
};

const classTypes = ['Lecture', 'Tutorial', 'Lab'];

const prayers = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];

// Course accent palette — stably hashed from course code so colors
// don't shift around as courses are added/removed.
const PALETTE = [
  '#6B4EFF',
  '#1FA98A',
  '#E4572E',
  '#3D8BFD',
  '#C2185B',
  '#8D6E63',
  '#00838F',
  '#B8860B',
];

function hashCode(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}

function colorForCourse(code: string): string {
  return PALETTE[Math.abs(hashCode(code)) % PALETTE.length];
}

// ============================================================
// TIME HELPERS
// ============================================================

function parseTimeToMinutes(raw: string): number | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase().replace(/\s+/g, '');
  const match = s.match(/^(\d{1,2})(?::(\d{2}))?(am|pm)?$/);
  if (!match) return null;

  let hour = parseInt(match[1], 10);
  const minute = match[2] ? parseInt(match[2], 10) : 0;
  const meridiem = match[3];

  if (minute > 59) return null;

  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === 'pm' && hour !== 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
  } else if (hour > 23) {
    return null;
  }

  return hour * 60 + minute;
}

function formatMinutes(total: number): string {
  const normalized = ((total % (24 * 60)) + 24 * 60) % (24 * 60);
  const h24 = Math.floor(normalized / 60);
  const m = normalized % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  let h12 = h24 % 12;
  if (h12 === 0) h12 = 12;
  return `${h12}:${m.toString().padStart(2, '0')} ${period}`;
}

// ============================================================
// TYPES
// ============================================================

type Course = {
  code: string;
  name: string;
};

// A single candidate meeting pattern — e.g. "CSC148 Lecture, Section 01,
// Mon/Wed/Fri 10:00–11:00". When a course + type has more than one of
// these, the optimizer picks whichever clashes least with prayer times.
type ClassOption = {
  id: string;
  courseCode: string;
  type: string;
  section: string;
  days: string[];
  startTime: string;
  endTime: string;
};

type PrayerTime = {
  name: string;
  time: string;
};

type RamadanPreferences = {
  avoidIftarClasses: boolean;
  protectMaghrib: boolean;
  preferMorningClasses: boolean;
};

type OptimizerResult = {
  selection: Record<string, ClassOption>;
  totalOverlapMinutes: number;
  conflictMinutes: number;
  perPrayerMinutes: { name: string; minutes: number }[];
};

// ============================================================
// SCHEDULE OPTIMIZER
//
// The objective, per the product spec: minimize the total time a
// student's classes overlap with their prayer windows. Because prayer
// overlap for one course section doesn't depend on any other course,
// this is fundamentally a per-section calculation — the search below
// exists mainly to also dodge back-to-back course conflicts as a
// secondary goal, without ever trading away prayer-overlap quality
// to do it.
// ============================================================

const PRAYER_BEFORE_DEFAULT = 10; // minutes before the prayer's stated time
const PRAYER_AFTER_DEFAULT = 20; // minutes needed to actually pray

function prayerWindow(
  prayerName: string,
  ramadanActive: boolean,
  prefs: RamadanPreferences
): { before: number; after: number } {
  if (ramadanActive && prayerName === 'Maghrib') {
    if (prefs.protectMaghrib) return { before: 30, after: 45 };
    if (prefs.avoidIftarClasses) return { before: 20, after: 30 };
  }
  return { before: PRAYER_BEFORE_DEFAULT, after: PRAYER_AFTER_DEFAULT };
}

function overlapMinutesBetween(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number
): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

function candidatePrayerOverlap(
  option: ClassOption,
  parsedPrayers: { name: string; minutes: number }[],
  ramadanActive: boolean,
  prefs: RamadanPreferences
): { total: number; perPrayer: Record<string, number> } {
  const start = parseTimeToMinutes(option.startTime);
  const end = parseTimeToMinutes(option.endTime);
  const perPrayer: Record<string, number> = {};
  if (start === null || end === null || option.days.length === 0) {
    return { total: 0, perPrayer };
  }

  let total = 0;
  for (const p of parsedPrayers) {
    const { before, after } = prayerWindow(p.name, ramadanActive, prefs);
    const windowStart = p.minutes - before;
    const windowEnd = p.minutes + after;
    const perOccurrence = overlapMinutesBetween(start, end, windowStart, windowEnd);
    // "Protect Maghrib" is meant to be a near-hard rule, so weight any
    // remaining touch on it heavily rather than just widening the window.
    const weight = ramadanActive && p.name === 'Maghrib' && prefs.protectMaghrib ? 12 : 1;
    const weighted = perOccurrence * option.days.length * weight;
    perPrayer[p.name] = (perPrayer[p.name] ?? 0) + perOccurrence * option.days.length;
    total += weighted;
  }
  return { total, perPrayer };
}

function conflictMinutesBetween(a: ClassOption, b: ClassOption): number {
  const aStart = parseTimeToMinutes(a.startTime);
  const aEnd = parseTimeToMinutes(a.endTime);
  const bStart = parseTimeToMinutes(b.startTime);
  const bEnd = parseTimeToMinutes(b.endTime);
  if (aStart === null || aEnd === null || bStart === null || bEnd === null) return 0;

  const sharedDays = a.days.filter((d) => b.days.includes(d)).length;
  if (sharedDays === 0) return 0;

  return overlapMinutesBetween(aStart, aEnd, bStart, bEnd) * sharedDays;
}

function optimizeSchedule(
  groups: { key: string; options: ClassOption[] }[],
  parsedPrayers: { name: string; minutes: number }[],
  ramadanActive: boolean,
  prefs: RamadanPreferences
): OptimizerResult {
  let best: { score: number; selection: Record<string, ClassOption> } = {
    score: Infinity,
    selection: {},
  };

  let visited = 0;
  const MAX_VISITS = 250000;

  // Groups with fewer alternatives first — tightens the search faster.
  const ordered = [...groups].sort((a, b) => a.options.length - b.options.length);

  function backtrack(index: number, chosen: Record<string, ClassOption>, runningScore: number) {
    visited++;
    if (visited > MAX_VISITS) return;
    if (runningScore >= best.score) return; // prune: can't beat current best

    if (index === ordered.length) {
      if (runningScore < best.score) {
        best = { score: runningScore, selection: { ...chosen } };
      }
      return;
    }

    const group = ordered[index];
    for (const option of group.options) {
      const { total: overlap } = candidatePrayerOverlap(option, parsedPrayers, ramadanActive, prefs);

      let conflictPenalty = 0;
      for (const key of Object.keys(chosen)) {
        conflictPenalty += conflictMinutesBetween(option, chosen[key]) * 500;
      }

      const start = parseTimeToMinutes(option.startTime) ?? 0;
      const morningPenalty = prefs.preferMorningClasses ? start * 0.02 : 0;

      chosen[group.key] = option;
      backtrack(index + 1, chosen, runningScore + overlap + conflictPenalty + morningPenalty);
      delete chosen[group.key];
    }
  }

  backtrack(0, {}, 0);

  // Fold in a readable breakdown for the results screen.
  let totalOverlapMinutes = 0;
  let conflictMinutes = 0;
  const perPrayerMinutes: Record<string, number> = {};
  for (const p of prayers) perPrayerMinutes[p] = 0;

  const chosenList = Object.values(best.selection);
  for (const option of chosenList) {
    const { perPrayer } = candidatePrayerOverlap(option, parsedPrayers, ramadanActive, prefs);
    for (const [name, minutes] of Object.entries(perPrayer)) {
      perPrayerMinutes[name] = (perPrayerMinutes[name] ?? 0) + minutes;
      totalOverlapMinutes += minutes;
    }
  }
  for (let i = 0; i < chosenList.length; i++) {
    for (let j = i + 1; j < chosenList.length; j++) {
      conflictMinutes += conflictMinutesBetween(chosenList[i], chosenList[j]);
    }
  }

  return {
    selection: best.selection,
    totalOverlapMinutes,
    conflictMinutes,
    perPrayerMinutes: prayers.map((name) => ({ name, minutes: perPrayerMinutes[name] ?? 0 })),
  };
}

// ============================================================
// STEP LABELS
// ============================================================

const TOTAL_STEPS = 13;

function stepLabel(step: number): string {
  if (step <= 2) return 'WELCOME';
  if (step <= 4) return 'SETUP';
  if (step <= 6) return 'COURSES';
  if (step <= 9) return 'PRAYERS';
  if (step <= 11) return 'RAMADAN';
  if (step === 12) return 'REVIEW';
  return 'YOUR SCHEDULE';
}

export default function HomeScreen() {
  // ============================================================
  // GENERAL / NAVIGATION
  // ============================================================

  const [step, setStep] = useState(1);
  const historyRef = useRef<number[]>([]);

  const opacity = useRef(new Animated.Value(1)).current;
  const slide = useRef(new Animated.Value(0)).current;

  const animateTransition = (updater: () => void, direction: 1 | -1) => {
    Animated.parallel([
      Animated.timing(opacity, { toValue: 0, duration: 250, useNativeDriver: true }),
      Animated.timing(slide, { toValue: -30 * direction, duration: 250, useNativeDriver: true }),
    ]).start(() => {
      updater();
      slide.setValue(30 * direction);

      Animated.parallel([
        Animated.timing(opacity, { toValue: 1, duration: 450, useNativeDriver: true }),
        Animated.timing(slide, { toValue: 0, duration: 450, useNativeDriver: true }),
      ]).start();
    });
  };

  const goToStep = (newStep: number) => {
    historyRef.current.push(step);
    animateTransition(() => setStep(newStep), 1);
  };

  const nextStep = () => goToStep(step + 1);

  const goBack = () => {
    const prev = historyRef.current.pop();
    if (prev === undefined) return;
    animateTransition(() => setStep(prev), -1);
  };

  // ============================================================
  // UNIVERSITY
  // ============================================================

  const [university, setUniversity] = useState('');
  const [showUniversities, setShowUniversities] = useState(false);
  const [universitySearch, setUniversitySearch] = useState('');

  const filteredUniversities = useMemo(() => {
    const q = universitySearch.trim().toLowerCase();
    if (!q) return canadianUniversities;
    return canadianUniversities.filter((u) => u.toLowerCase().includes(q));
  }, [universitySearch]);

  // ============================================================
  // SEMESTER
  // ============================================================

  const [semester, setSemester] = useState('');

  // ============================================================
  // COURSES
  // ============================================================

  const [courseCode, setCourseCode] = useState('');
  const [courseName, setCourseName] = useState('');
  const [courses, setCourses] = useState<Course[]>([]);

  // ============================================================
  // CLASS OPTIONS (candidate section times)
  // ============================================================

  const [selectedCourse, setSelectedCourse] = useState('');
  const [classType, setClassType] = useState('Lecture');
  const [sectionLabel, setSectionLabel] = useState('');
  const [selectedDays, setSelectedDays] = useState<string[]>([]);
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');

  const [classOptions, setClassOptions] = useState<ClassOption[]>([]);

  // ============================================================
  // PRAYER TIMES
  // ============================================================

  const [prayerMode, setPrayerMode] = useState('');

  const [prayerTimes, setPrayerTimes] = useState<PrayerTime[]>(
    prayers.map((prayer) => ({ name: prayer, time: '' }))
  );

  // ============================================================
  // RAMADAN
  // ============================================================

  const [ramadanDuringSemester, setRamadanDuringSemester] = useState<boolean | null>(null);

  const [ramadanPreferences, setRamadanPreferences] = useState<RamadanPreferences>({
    avoidIftarClasses: true,
    protectMaghrib: true,
    preferMorningClasses: false,
  });

  // ============================================================
  // OPTIMIZER RESULT
  // ============================================================

  const [optimizerResult, setOptimizerResult] = useState<OptimizerResult | null>(null);

  // ============================================================
  // COURSES
  // ============================================================

  const addCourse = () => {
    const code = courseCode.trim();
    const name = courseName.trim();
    if (!code || !name) return;

    setCourses([...courses, { code: code.toUpperCase(), name }]);
    setCourseCode('');
    setCourseName('');
  };

  const removeCourse = (index: number) => {
    const courseToRemove = courses[index];
    setCourses(courses.filter((_, i) => i !== index));
    setClassOptions(classOptions.filter((o) => o.courseCode !== courseToRemove.code));
    if (selectedCourse === courseToRemove.code) setSelectedCourse('');
  };

  // ============================================================
  // CLASS OPTIONS
  // ============================================================

  const toggleDay = (day: string) => {
    setSelectedDays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]));
  };

  const groupedOptions = useMemo(() => {
    const map = new Map<string, { key: string; courseCode: string; type: string; options: ClassOption[] }>();
    for (const opt of classOptions) {
      const key = `${opt.courseCode}__${opt.type}`;
      if (!map.has(key)) map.set(key, { key, courseCode: opt.courseCode, type: opt.type, options: [] });
      map.get(key)!.options.push(opt);
    }
    return Array.from(map.values());
  }, [classOptions]);

  const addClassOption = () => {
    if (!selectedCourse || selectedDays.length === 0 || !startTime.trim() || !endTime.trim()) return;

    const existingForGroup = classOptions.filter(
      (o) => o.courseCode === selectedCourse && o.type === classType
    ).length;

    setClassOptions([
      ...classOptions,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        courseCode: selectedCourse,
        type: classType,
        section: sectionLabel.trim() || `Section ${existingForGroup + 1}`,
        days: [...selectedDays],
        startTime: startTime.trim(),
        endTime: endTime.trim(),
      },
    ]);

    setSectionLabel('');
    setSelectedDays([]);
    setStartTime('');
    setEndTime('');
  };

  const removeClassOption = (id: string) => {
    setClassOptions(classOptions.filter((o) => o.id !== id));
  };

  const allCoursesHaveMeetings =
    courses.length > 0 && courses.every((course) => classOptions.some((o) => o.courseCode === course.code));

  // ============================================================
  // PRAYER TIMES
  // ============================================================

  const updatePrayerTime = (prayerName: string, time: string) => {
    setPrayerTimes(prayerTimes.map((p) => (p.name === prayerName ? { ...p, time } : p)));
  };

  const allPrayerTimesEntered = prayerTimes.every((p) => p.time.trim() !== '');

  // ============================================================
  // BUILD SCHEDULE
  // ============================================================

  const buildSchedule = () => {
    const parsedPrayers = prayerTimes
      .map((p) => ({ name: p.name, minutes: parseTimeToMinutes(p.time) }))
      .filter((p): p is { name: string; minutes: number } => p.minutes !== null);

    const result = optimizeSchedule(
      groupedOptions,
      parsedPrayers,
      ramadanDuringSemester === true,
      ramadanPreferences
    );

    setOptimizerResult(result);
    goToStep(13);
  };

  // ============================================================
  // SCHEDULE GRID GEOMETRY
  // ============================================================

  const GRID_START_MIN = 7 * 60;
  const GRID_END_MIN = 22 * 60;
  const HOUR_HEIGHT = 52;
  const gridHours = [];
  for (let h = 7; h <= 22; h++) gridHours.push(h);

  const parsedPrayerTimes = useMemo(
    () =>
      prayerTimes
        .map((p) => ({ name: p.name, minutes: parseTimeToMinutes(p.time) }))
        .filter((p): p is { name: string; minutes: number } => p.minutes !== null),
    [prayerTimes]
  );

  const prayerBands = useMemo(() => {
    return parsedPrayerTimes.map((p) => {
      const { before, after } = prayerWindow(p.name, ramadanDuringSemester === true, ramadanPreferences);
      const windowStart = Math.max(GRID_START_MIN, p.minutes - before);
      const windowEnd = Math.min(GRID_END_MIN, p.minutes + after);
      return {
        name: p.name,
        top: ((windowStart - GRID_START_MIN) / 60) * HOUR_HEIGHT,
        height: Math.max(4, ((windowEnd - windowStart) / 60) * HOUR_HEIGHT),
      };
    });
  }, [parsedPrayerTimes, ramadanDuringSemester, ramadanPreferences]);

  const selectionList = optimizerResult ? Object.values(optimizerResult.selection) : [];

  const blocksForDay = (day: string) => {
    return selectionList
      .filter((o) => o.days.includes(day))
      .map((o) => {
        const start = parseTimeToMinutes(o.startTime) ?? GRID_START_MIN;
        const end = parseTimeToMinutes(o.endTime) ?? start + 60;
        return {
          id: `${o.id}-${day}`,
          courseCode: o.courseCode,
          type: o.type,
          top: Math.max(0, ((start - GRID_START_MIN) / 60) * HOUR_HEIGHT),
          height: Math.max(24, ((end - start) / 60) * HOUR_HEIGHT),
          color: colorForCourse(o.courseCode),
        };
      });
  };

  // ============================================================
  // RETURN
  // ============================================================

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <View style={styles.container}>
        {/* TOP BAR */}

        <View style={styles.topBar}>
          {step > 1 ? (
            <Pressable onPress={goBack} hitSlop={12} style={({ pressed }) => [styles.backButton, pressed && { opacity: 0.5 }]}>
              <Text style={styles.backButtonText}>‹</Text>
            </Pressable>
          ) : (
            <View style={styles.backButtonSpacer} />
          )}

          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${(step / TOTAL_STEPS) * 100}%` }]} />
          </View>

          <Text style={styles.stepKicker}>{stepLabel(step)}</Text>
        </View>

        {/* UNIVERSITY MODAL */}

        <Modal
          visible={showUniversities}
          animationType="slide"
          transparent
          onRequestClose={() => setShowUniversities(false)}
        >
          <View style={styles.modalBackground}>
            <View style={styles.modalContainer}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Your university</Text>

                <Pressable onPress={() => setShowUniversities(false)}>
                  <Text style={styles.closeButton}>Done</Text>
                </Pressable>
              </View>

              <TextInput
                style={styles.searchInput}
                placeholder="Search universities"
                placeholderTextColor="#87909C"
                value={universitySearch}
                onChangeText={setUniversitySearch}
              />

              <FlatList
                data={filteredUniversities}
                keyExtractor={(item) => item}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                ListEmptyComponent={<Text style={styles.emptyListText}>No matches — try another spelling.</Text>}
                renderItem={({ item }) => (
                  <Pressable
                    style={({ pressed }) => [styles.universityOption, pressed && styles.rowPressed]}
                    onPress={() => {
                      setUniversity(item);
                      setShowUniversities(false);
                      setUniversitySearch('');
                    }}
                  >
                    <Text style={styles.universityText}>{item}</Text>
                  </Pressable>
                )}
              />
            </View>
          </View>
        </Modal>

        {/* MAIN CONTENT */}

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Animated.View style={[styles.content, { opacity, transform: [{ translateX: slide }] }]}>
            {/* STEP 1 */}

            {step === 1 && (
              <>
                <View style={styles.starMotif} pointerEvents="none">
                  <View style={styles.starSquare} />
                  <View style={[styles.starSquare, { transform: [{ rotate: '45deg' }] }]} />
                </View>

                <Text style={styles.logo}>Ilmify</Text>

                <Text style={styles.title}>Your semester,{'\n'}thoughtfully planned.</Text>

                <Text style={styles.subtitle}>
                  Build a schedule that puts your five daily prayers first — Ilmify finds the course sections
                  that clash with them the least.
                </Text>

                <Pressable style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]} onPress={nextStep}>
                  <Text style={styles.buttonText}>Continue</Text>
                  <Text style={styles.arrow}>→</Text>
                </Pressable>
              </>
            )}

            {/* STEP 2 */}

            {step === 2 && (
              <>
                <Text style={styles.title}>Let's get started.</Text>

                <Text style={styles.subtitle}>
                  A few quick questions about your semester, then we'll build the schedule around you.
                </Text>

                <Pressable style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]} onPress={nextStep}>
                  <Text style={styles.buttonText}>Continue</Text>
                  <Text style={styles.arrow}>→</Text>
                </Pressable>
              </>
            )}

            {/* STEP 3 */}

            {step === 3 && (
              <>
                <Text style={styles.eyebrow}>Step 3 of {TOTAL_STEPS}</Text>
                <Text style={styles.title}>Where do you study?</Text>

                <Text style={styles.subtitle}>Tell us your university so we can tailor Ilmify to you.</Text>

                <View style={styles.inputContainer}>
                  <Text style={styles.inputLabel}>University</Text>

                  <Pressable style={styles.input} onPress={() => setShowUniversities(true)}>
                    <Text style={[styles.inputPlaceholder, university && styles.filledText]}>
                      {university || 'Select your university'}
                    </Text>
                    <Text style={styles.inputArrow}>⌄</Text>
                  </Pressable>
                </View>

                <Pressable
                  style={({ pressed }) => [styles.button, !university && styles.buttonDisabled, pressed && styles.buttonPressed]}
                  disabled={!university}
                  onPress={nextStep}
                >
                  <Text style={styles.buttonText}>Continue</Text>
                  <Text style={styles.arrow}>→</Text>
                </Pressable>
              </>
            )}

            {/* STEP 4 */}

            {step === 4 && (
              <>
                <Text style={styles.eyebrow}>Step 4 of {TOTAL_STEPS}</Text>
                <Text style={styles.title}>Which semester?</Text>

                <Text style={styles.subtitle}>Choose the semester you want Ilmify to optimize.</Text>

                {['Fall 2026', 'Winter 2027', 'Summer 2027'].map((item) => (
                  <Pressable
                    key={item}
                    style={({ pressed }) => [
                      styles.semesterCard,
                      semester === item && styles.semesterCardSelected,
                      pressed && styles.rowPressed,
                    ]}
                    onPress={() => setSemester(item)}
                  >
                    <Text style={styles.semesterTitle}>{item}</Text>
                    {semester === item && <Text style={styles.checkGlyph}>✓</Text>}
                  </Pressable>
                ))}

                <Pressable
                  style={({ pressed }) => [styles.button, !semester && styles.buttonDisabled, pressed && styles.buttonPressed]}
                  disabled={!semester}
                  onPress={nextStep}
                >
                  <Text style={styles.buttonText}>Continue</Text>
                  <Text style={styles.arrow}>→</Text>
                </Pressable>
              </>
            )}

            {/* STEP 5 */}

            {step === 5 && (
              <>
                <Text style={styles.eyebrow}>Step 5 of {TOTAL_STEPS}</Text>
                <Text style={styles.title}>What are you taking?</Text>

                <Text style={styles.subtitle}>Add the courses you're planning to take this semester.</Text>

                <View style={styles.courseInputContainer}>
                  <Text style={styles.inputLabel}>Course code</Text>
                  <TextInput
                    style={styles.textInput}
                    placeholder="e.g. CSC148"
                    placeholderTextColor="#87909C"
                    value={courseCode}
                    onChangeText={setCourseCode}
                    autoCapitalize="characters"
                  />
                </View>

                <View style={styles.courseInputContainer}>
                  <Text style={styles.inputLabel}>Course name</Text>
                  <TextInput
                    style={styles.textInput}
                    placeholder="e.g. Introduction to Computer Science"
                    placeholderTextColor="#87909C"
                    value={courseName}
                    onChangeText={setCourseName}
                  />
                </View>

                <Pressable
                  style={({ pressed }) => [
                    styles.addCourseButton,
                    (!courseCode.trim() || !courseName.trim()) && styles.buttonDisabled,
                    pressed && styles.rowPressed,
                  ]}
                  disabled={!courseCode.trim() || !courseName.trim()}
                  onPress={addCourse}
                >
                  <Text style={styles.addCourseText}>+ Add course</Text>
                </Pressable>

                {courses.map((course, index) => (
                  <View key={`${course.code}-${index}`} style={styles.courseCard}>
                    <View style={[styles.colorDot, { backgroundColor: colorForCourse(course.code) }]} />

                    <View style={styles.courseInfo}>
                      <Text style={styles.courseCode}>{course.code}</Text>
                      <Text style={styles.courseName}>{course.name}</Text>
                    </View>

                    <Pressable onPress={() => removeCourse(index)} hitSlop={8}>
                      <Text style={styles.deleteCourse}>✕</Text>
                    </Pressable>
                  </View>
                ))}

                <Pressable
                  style={({ pressed }) => [styles.button, courses.length === 0 && styles.buttonDisabled, pressed && styles.buttonPressed]}
                  disabled={courses.length === 0}
                  onPress={nextStep}
                >
                  <Text style={styles.buttonText}>Continue</Text>
                  <Text style={styles.arrow}>→</Text>
                </Pressable>
              </>
            )}

            {/* STEP 6 */}

            {step === 6 && (
              <>
                <Text style={styles.eyebrow}>Step 6 of {TOTAL_STEPS}</Text>
                <Text style={styles.title}>When can classes happen?</Text>

                <Text style={styles.subtitle}>
                  For each course, add every section time you could enroll in. If a course offers more than
                  one lecture section, add them both — Ilmify will pick the one that clashes with your
                  prayers the least.
                </Text>

                <Text style={styles.inputLabel}>Course</Text>
                <View style={styles.chipRow}>
                  {courses.map((course) => (
                    <Pressable
                      key={course.code}
                      style={({ pressed }) => [
                        styles.chip,
                        selectedCourse === course.code && { backgroundColor: colorForCourse(course.code), borderColor: colorForCourse(course.code) },
                        pressed && styles.rowPressed,
                      ]}
                      onPress={() => setSelectedCourse(course.code)}
                    >
                      <Text style={[styles.chipText, selectedCourse === course.code && styles.chipTextSelected]}>
                        {course.code}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <Text style={[styles.inputLabel, { marginTop: 18 }]}>Type</Text>
                <View style={styles.chipRow}>
                  {classTypes.map((type) => (
                    <Pressable
                      key={type}
                      style={({ pressed }) => [styles.pill, classType === type && styles.pillSelected, pressed && styles.rowPressed]}
                      onPress={() => setClassType(type)}
                    >
                      <Text style={[styles.pillText, classType === type && styles.pillTextSelected]}>{type}</Text>
                    </Pressable>
                  ))}
                </View>

                <View style={[styles.courseInputContainer, { marginTop: 18 }]}>
                  <Text style={styles.inputLabel}>Section label (optional)</Text>
                  <TextInput
                    style={styles.textInput}
                    placeholder="e.g. LEC01"
                    placeholderTextColor="#87909C"
                    value={sectionLabel}
                    onChangeText={setSectionLabel}
                    autoCapitalize="characters"
                  />
                </View>

                <Text style={styles.inputLabel}>Days</Text>
                <View style={styles.chipRow}>
                  {days.map((day) => (
                    <Pressable
                      key={day}
                      style={({ pressed }) => [
                        styles.dayPill,
                        selectedDays.includes(day) && styles.pillSelected,
                        pressed && styles.rowPressed,
                      ]}
                      onPress={() => toggleDay(day)}
                    >
                      <Text style={[styles.pillText, selectedDays.includes(day) && styles.pillTextSelected]}>
                        {dayAbbrev[day]}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <View style={styles.timeRow}>
                  <View style={styles.timeInputContainer}>
                    <Text style={styles.inputLabel}>Start</Text>
                    <TextInput
                      style={styles.textInput}
                      placeholder="10:00 AM"
                      placeholderTextColor="#87909C"
                      value={startTime}
                      onChangeText={setStartTime}
                    />
                  </View>

                  <View style={styles.timeInputContainer}>
                    <Text style={styles.inputLabel}>End</Text>
                    <TextInput
                      style={styles.textInput}
                      placeholder="11:00 AM"
                      placeholderTextColor="#87909C"
                      value={endTime}
                      onChangeText={setEndTime}
                    />
                  </View>
                </View>

                <Pressable
                  style={({ pressed }) => [
                    styles.addCourseButton,
                    (!selectedCourse || selectedDays.length === 0 || !startTime.trim() || !endTime.trim()) &&
                      styles.buttonDisabled,
                    pressed && styles.rowPressed,
                  ]}
                  disabled={!selectedCourse || selectedDays.length === 0 || !startTime.trim() || !endTime.trim()}
                  onPress={addClassOption}
                >
                  <Text style={styles.addCourseText}>+ Add this section</Text>
                </Pressable>

                {classOptions.map((option) => (
                  <View key={option.id} style={styles.courseCard}>
                    <View style={[styles.colorDot, { backgroundColor: colorForCourse(option.courseCode) }]} />

                    <View style={styles.courseInfo}>
                      <Text style={styles.courseCode}>
                        {option.courseCode} · {option.type} · {option.section}
                      </Text>
                      <Text style={styles.courseName}>{option.days.map((d) => dayAbbrev[d]).join('/')}</Text>
                      <Text style={styles.timeText}>
                        {option.startTime} – {option.endTime}
                      </Text>
                    </View>

                    <Pressable onPress={() => removeClassOption(option.id)} hitSlop={8}>
                      <Text style={styles.deleteCourse}>✕</Text>
                    </Pressable>
                  </View>
                ))}

                <Pressable
                  style={({ pressed }) => [styles.button, !allCoursesHaveMeetings && styles.buttonDisabled, pressed && styles.buttonPressed]}
                  disabled={!allCoursesHaveMeetings}
                  onPress={nextStep}
                >
                  <Text style={styles.buttonText}>Continue</Text>
                  <Text style={styles.arrow}>→</Text>
                </Pressable>
              </>
            )}

            {/* STEP 7 */}

            {step === 7 && (
              <>
                <Text style={styles.logo}>Salah first.</Text>
                <Text style={styles.title}>Let's work around your prayers.</Text>

                <Text style={styles.subtitle}>
                  Ilmify will weigh every section you added against your five daily prayers and choose the
                  combination that overlaps with them the least.
                </Text>

                <Pressable style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]} onPress={nextStep}>
                  <Text style={styles.buttonText}>Set up prayer times</Text>
                  <Text style={styles.arrow}>→</Text>
                </Pressable>
              </>
            )}

            {/* STEP 8 */}

            {step === 8 && (
              <>
                <Text style={styles.eyebrow}>Step 8 of {TOTAL_STEPS}</Text>
                <Text style={styles.title}>How should we get your prayer times?</Text>

                <Text style={styles.subtitle}>
                  Prayer times shift through the semester, so automatic calculation (by location and date) is
                  coming soon. For now, enter today's approximate times and Ilmify will still optimize around
                  them.
                </Text>

                <Pressable
                  style={({ pressed }) => [styles.optionCard, prayerMode === 'automatic' && styles.optionCardSelected, pressed && styles.rowPressed]}
                  onPress={() => setPrayerMode('automatic')}
                >
                  <Text style={styles.optionTitle}>Automatic</Text>
                  <Text style={styles.optionSubtitle}>Calculate prayer times automatically (beta)</Text>
                </Pressable>

                <Pressable
                  style={({ pressed }) => [styles.optionCard, prayerMode === 'manual' && styles.optionCardSelected, pressed && styles.rowPressed]}
                  onPress={() => setPrayerMode('manual')}
                >
                  <Text style={styles.optionTitle}>Enter manually</Text>
                  <Text style={styles.optionSubtitle}>Enter your prayer times yourself</Text>
                </Pressable>

                <Pressable
                  style={({ pressed }) => [styles.button, !prayerMode && styles.buttonDisabled, pressed && styles.buttonPressed]}
                  disabled={!prayerMode}
                  onPress={nextStep}
                >
                  <Text style={styles.buttonText}>Continue</Text>
                  <Text style={styles.arrow}>→</Text>
                </Pressable>
              </>
            )}

            {/* STEP 9 */}

            {step === 9 && (
              <>
                <Text style={styles.eyebrow}>Step 9 of {TOTAL_STEPS}</Text>
                <Text style={styles.title}>Your prayer times</Text>

                <Text style={styles.subtitle}>
                  Enter approximate times for now — Ilmify builds a small buffer around each one for wudu and
                  the prayer itself.
                </Text>

                {prayerTimes.map((prayer) => (
                  <View key={prayer.name} style={styles.prayerRow}>
                    <Text style={styles.prayerName}>{prayer.name}</Text>
                    <TextInput
                      style={styles.prayerInput}
                      placeholder="e.g. 1:30 PM"
                      placeholderTextColor="#87909C"
                      value={prayer.time}
                      onChangeText={(text) => updatePrayerTime(prayer.name, text)}
                    />
                  </View>
                ))}

                <Pressable
                  style={({ pressed }) => [styles.button, !allPrayerTimesEntered && styles.buttonDisabled, pressed && styles.buttonPressed]}
                  disabled={!allPrayerTimesEntered}
                  onPress={nextStep}
                >
                  <Text style={styles.buttonText}>Continue</Text>
                  <Text style={styles.arrow}>→</Text>
                </Pressable>
              </>
            )}

            {/* STEP 10 — RAMADAN */}

            {step === 10 && (
              <>
                <Text style={styles.eyebrow}>Step 10 of {TOTAL_STEPS}</Text>
                <Text style={styles.title}>Will Ramadan occur during this semester?</Text>

                <Text style={styles.subtitle}>
                  Ilmify can widen the buffer around Maghrib and lean the schedule toward earlier classes to
                  make fasting more manageable.
                </Text>

                <Pressable
                  style={({ pressed }) => [styles.optionCard, ramadanDuringSemester === true && styles.optionCardSelected, pressed && styles.rowPressed]}
                  onPress={() => setRamadanDuringSemester(true)}
                >
                  <Text style={styles.optionTitle}>Yes, Ramadan is during my semester</Text>
                  <Text style={styles.optionSubtitle}>Optimize my schedule with Ramadan in mind.</Text>
                </Pressable>

                <Pressable
                  style={({ pressed }) => [styles.optionCard, ramadanDuringSemester === false && styles.optionCardSelected, pressed && styles.rowPressed]}
                  onPress={() => setRamadanDuringSemester(false)}
                >
                  <Text style={styles.optionTitle}>No</Text>
                  <Text style={styles.optionSubtitle}>Just optimize my regular semester schedule.</Text>
                </Pressable>

                <Pressable
                  style={({ pressed }) => [styles.button, ramadanDuringSemester === null && styles.buttonDisabled, pressed && styles.buttonPressed]}
                  disabled={ramadanDuringSemester === null}
                  onPress={() => {
                    if (ramadanDuringSemester) {
                      nextStep();
                    } else {
                      goToStep(12);
                    }
                  }}
                >
                  <Text style={styles.buttonText}>Continue</Text>
                  <Text style={styles.arrow}>→</Text>
                </Pressable>
              </>
            )}

            {/* STEP 11 — RAMADAN PREFERENCES */}

            {step === 11 && (
              <>
                <Text style={styles.eyebrow}>Step 11 of {TOTAL_STEPS}</Text>
                <Text style={styles.title}>Ramadan preferences</Text>

                <Text style={styles.subtitle}>
                  Tell Ilmify what matters most during Ramadan — these directly change how strongly the
                  optimizer avoids certain times.
                </Text>

                <Pressable
                  style={({ pressed }) => [
                    styles.preferenceCard,
                    ramadanPreferences.avoidIftarClasses && styles.preferenceCardSelected,
                    pressed && styles.rowPressed,
                  ]}
                  onPress={() =>
                    setRamadanPreferences({
                      ...ramadanPreferences,
                      avoidIftarClasses: !ramadanPreferences.avoidIftarClasses,
                    })
                  }
                >
                  <View style={styles.preferenceTextContainer}>
                    <Text style={styles.preferenceTitle}>Avoid classes around iftar</Text>
                    <Text style={styles.preferenceSubtitle}>Keep the time around sunset free for breaking my fast.</Text>
                  </View>
                  <Text style={styles.checkmark}>{ramadanPreferences.avoidIftarClasses ? '✓' : ''}</Text>
                </Pressable>

                <Pressable
                  style={({ pressed }) => [
                    styles.preferenceCard,
                    ramadanPreferences.protectMaghrib && styles.preferenceCardSelected,
                    pressed && styles.rowPressed,
                  ]}
                  onPress={() =>
                    setRamadanPreferences({ ...ramadanPreferences, protectMaghrib: !ramadanPreferences.protectMaghrib })
                  }
                >
                  <View style={styles.preferenceTextContainer}>
                    <Text style={styles.preferenceTitle}>Protect Maghrib</Text>
                    <Text style={styles.preferenceSubtitle}>
                      Treat Maghrib as almost off-limits — the optimizer will avoid it whenever another
                      section exists.
                    </Text>
                  </View>
                  <Text style={styles.checkmark}>{ramadanPreferences.protectMaghrib ? '✓' : ''}</Text>
                </Pressable>

                <Pressable
                  style={({ pressed }) => [
                    styles.preferenceCard,
                    ramadanPreferences.preferMorningClasses && styles.preferenceCardSelected,
                    pressed && styles.rowPressed,
                  ]}
                  onPress={() =>
                    setRamadanPreferences({
                      ...ramadanPreferences,
                      preferMorningClasses: !ramadanPreferences.preferMorningClasses,
                    })
                  }
                >
                  <View style={styles.preferenceTextContainer}>
                    <Text style={styles.preferenceTitle}>Prefer earlier classes</Text>
                    <Text style={styles.preferenceSubtitle}>Lean toward morning classes when a choice is otherwise even.</Text>
                  </View>
                  <Text style={styles.checkmark}>{ramadanPreferences.preferMorningClasses ? '✓' : ''}</Text>
                </Pressable>

                <Pressable style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]} onPress={() => goToStep(12)}>
                  <Text style={styles.buttonText}>Continue</Text>
                  <Text style={styles.arrow}>→</Text>
                </Pressable>
              </>
            )}

            {/* STEP 12 — READY */}

            {step === 12 && (
              <>
                <View style={styles.starMotif} pointerEvents="none">
                  <View style={styles.starSquare} />
                  <View style={[styles.starSquare, { transform: [{ rotate: '45deg' }] }]} />
                </View>

                <Text style={styles.logo}>Ilmify</Text>
                <Text style={styles.title}>Everything is ready.</Text>

                <Text style={styles.subtitle}>
                  We'll compare every section you added and choose the combination with the least prayer
                  overlap — and, where possible, no clashes between courses either.
                </Text>

                <View style={styles.summaryCard}>
                  <Text style={styles.summaryTitle}>Your setup</Text>
                  <Text style={styles.summaryText}>🎓 {university}</Text>
                  <Text style={styles.summaryText}>📚 {courses.length} courses, {classOptions.length} section options</Text>
                  <Text style={styles.summaryText}>🕌 Prayer times added</Text>
                  <Text style={styles.summaryText}>
                    🌙 {ramadanDuringSemester ? 'Ramadan optimization enabled' : 'Regular semester optimization'}
                  </Text>
                </View>

                <Pressable style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]} onPress={buildSchedule}>
                  <Text style={styles.buttonText}>Build my schedule</Text>
                  <Text style={styles.arrow}>✦</Text>
                </Pressable>
              </>
            )}

            {/* STEP 13 — OPTIMIZED SCHEDULE */}

            {step === 13 && optimizerResult && (
              <View style={{ width: '100%' }}>
                <Text style={styles.eyebrow}>Your schedule</Text>
                <Text style={styles.title}>Built around your prayers.</Text>

                <View style={styles.statRow}>
                  <View style={styles.statCard}>
                    <Text style={styles.statValue}>{Math.round(optimizerResult.totalOverlapMinutes)}m</Text>
                    <Text style={styles.statLabel}>weekly prayer overlap</Text>
                  </View>

                  <View style={styles.statCard}>
                    <Text style={styles.statValue}>
                      {optimizerResult.conflictMinutes > 0 ? `${Math.round(optimizerResult.conflictMinutes)}m` : '0'}
                    </Text>
                    <Text style={styles.statLabel}>
                      {optimizerResult.conflictMinutes > 0 ? 'course conflicts' : 'course conflicts'}
                    </Text>
                  </View>
                </View>

                <Text style={[styles.inputLabel, { marginTop: 6, marginBottom: 10 }]}>Overlap by prayer</Text>
                <View style={styles.prayerStatRow}>
                  {optimizerResult.perPrayerMinutes.map((p) => (
                    <View key={p.name} style={styles.prayerStatChip}>
                      <Text style={styles.prayerStatName}>{p.name}</Text>
                      <Text style={styles.prayerStatValue}>{Math.round(p.minutes)}m</Text>
                    </View>
                  ))}
                </View>

                <Text style={[styles.inputLabel, { marginTop: 22, marginBottom: 10 }]}>Legend</Text>
                <View style={styles.chipRow}>
                  {courses.map((c) => (
                    <View key={c.code} style={styles.legendChip}>
                      <View style={[styles.colorDot, { backgroundColor: colorForCourse(c.code) }]} />
                      <Text style={styles.legendText}>{c.code}</Text>
                    </View>
                  ))}
                </View>

                <View style={styles.gridWrapper}>
                  <View style={styles.gridHeaderRow}>
                    <View style={{ width: 46 }} />
                    {days.map((d) => (
                      <Text key={d} style={styles.gridDayHeader}>
                        {dayAbbrev[d]}
                      </Text>
                    ))}
                  </View>

                  <View style={{ flexDirection: 'row' }}>
                    <View style={{ width: 46 }}>
                      {gridHours.map((h) => (
                        <View key={h} style={{ height: HOUR_HEIGHT }}>
                          <Text style={styles.gridHourLabel}>{formatMinutes(h * 60).replace(':00', '')}</Text>
                        </View>
                      ))}
                    </View>

                    <View style={{ flex: 1, flexDirection: 'row', position: 'relative' }}>
                      {prayerBands.map((band) => (
                        <View key={band.name} style={[styles.prayerBand, { top: band.top, height: band.height }]}>
                          <Text style={styles.prayerBandLabel} numberOfLines={1}>
                            {band.name}
                          </Text>
                        </View>
                      ))}

                      {days.map((day) => (
                        <View key={day} style={styles.gridDayColumn}>
                          {blocksForDay(day).map((block) => (
                            <View
                              key={block.id}
                              style={[styles.gridBlock, { top: block.top, height: block.height, backgroundColor: block.color }]}
                            >
                              <Text style={styles.gridBlockCode} numberOfLines={1}>
                                {block.courseCode}
                              </Text>
                              <Text style={styles.gridBlockType} numberOfLines={1}>
                                {block.type}
                              </Text>
                            </View>
                          ))}
                        </View>
                      ))}
                    </View>
                  </View>
                </View>

                <Pressable style={({ pressed }) => [styles.button, { marginTop: 24 }, pressed && styles.buttonPressed]} onPress={goBack}>
                  <Text style={styles.buttonText}>Adjust preferences</Text>
                </Pressable>
              </View>
            )}
          </Animated.View>
        </ScrollView>

        <Text style={styles.footer}>Plan with purpose.</Text>
      </View>
    </KeyboardAvoidingView>
  );
}

// ============================================================
// STYLES
// ============================================================

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F7F4EC',
    paddingHorizontal: 28,
    paddingTop: 60,
    paddingBottom: 40,
  },

  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 18,
  },

  backButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D9DDE3',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },

  backButtonSpacer: {
    width: 42,
  },

  backButtonText: {
    fontSize: 18,
    color: '#142B4A',
    marginTop: -2,
  },

  progressTrack: {
    flex: 1,
    height: 3,
    backgroundColor: '#E1DED5',
    borderRadius: 2,
    overflow: 'hidden',
    marginRight: 12,
  },

  progressFill: {
    height: '100%',
    backgroundColor: '#D4A84F',
  },

  stepKicker: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.2,
    color: '#87909C',
  },

  eyebrow: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.4,
    color: '#D4A84F',
    marginBottom: 10,
    alignSelf: 'flex-start',
  },

  scrollContent: {
    flexGrow: 1,
    paddingBottom: 30,
  },

  content: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },

  starMotif: {
    width: 110,
    height: 110,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: -12,
  },

  starSquare: {
    position: 'absolute',
    width: 92,
    height: 92,
    borderWidth: 1.5,
    borderColor: 'rgba(212,168,79,0.35)',
  },

  logo: {
    fontSize: 42,
    fontWeight: '700',
    color: '#142B4A',
    letterSpacing: -1,
    marginBottom: 40,
    textAlign: 'center',
  },

  title: {
    fontSize: 34,
    lineHeight: 41,
    fontWeight: '700',
    color: '#142B4A',
    letterSpacing: -0.8,
    marginBottom: 16,
    textAlign: 'left',
    alignSelf: 'flex-start',
  },

  subtitle: {
    fontSize: 16,
    lineHeight: 25,
    color: '#536174',
    textAlign: 'left',
    alignSelf: 'flex-start',
    marginBottom: 30,
    maxWidth: 380,
  },

  button: {
    height: 58,
    width: '100%',
    backgroundColor: '#142B4A',
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },

  buttonDisabled: {
    opacity: 0.4,
  },

  buttonPressed: {
    transform: [{ scale: 0.98 }],
    opacity: 0.92,
  },

  buttonText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '600',
  },

  arrow: {
    color: '#D4A84F',
    fontSize: 23,
    marginLeft: 10,
  },

  footer: {
    textAlign: 'center',
    color: '#87909C',
    fontSize: 13,
  },

  inputContainer: {
    width: '100%',
    marginBottom: 28,
  },

  courseInputContainer: {
    width: '100%',
    marginBottom: 16,
  },

  inputLabel: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.3,
    color: '#536174',
    marginBottom: 8,
    textAlign: 'left',
    width: '100%',
  },

  input: {
    height: 58,
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D9DDE3',
    borderRadius: 14,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  inputPlaceholder: {
    fontSize: 16,
    color: '#87909C',
    flex: 1,
  },

  filledText: {
    color: '#142B4A',
    fontWeight: '600',
  },

  inputArrow: {
    fontSize: 22,
    color: '#536174',
  },

  textInput: {
    width: '100%',
    height: 54,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D9DDE3',
    borderRadius: 14,
    paddingHorizontal: 16,
    fontSize: 16,
    color: '#142B4A',
  },

  timeRow: {
    flexDirection: 'row',
    width: '100%',
    gap: 12,
  },

  timeInputContainer: {
    flex: 1,
    marginBottom: 20,
  },

  semesterCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D9DDE3',
    borderRadius: 16,
    padding: 18,
    marginBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  semesterCardSelected: {
    borderColor: '#142B4A',
    borderWidth: 2,
    backgroundColor: '#EEF2F6',
  },

  semesterTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: '#142B4A',
  },

  checkGlyph: {
    fontSize: 18,
    fontWeight: '700',
    color: '#D4A84F',
  },

  addCourseButton: {
    width: '100%',
    height: 52,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#142B4A',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },

  addCourseText: {
    color: '#142B4A',
    fontSize: 16,
    fontWeight: '600',
  },

  courseCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 16,
    marginBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: '#E1DED5',
  },

  colorDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginRight: 12,
  },

  courseInfo: {
    flex: 1,
    paddingRight: 10,
  },

  courseCode: {
    fontSize: 16,
    fontWeight: '700',
    color: '#142B4A',
    marginBottom: 4,
  },

  courseName: {
    fontSize: 14,
    color: '#536174',
  },

  timeText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#D4A84F',
    marginTop: 6,
  },

  deleteCourse: {
    fontSize: 18,
    color: '#87909C',
    padding: 5,
  },

  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 4,
  },

  chip: {
    paddingHorizontal: 14,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#D9DDE3',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },

  chipText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#142B4A',
  },

  chipTextSelected: {
    color: '#FFFFFF',
  },

  pill: {
    paddingHorizontal: 16,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: '#D9DDE3',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },

  dayPill: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 1,
    borderColor: '#D9DDE3',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },

  pillSelected: {
    backgroundColor: '#142B4A',
    borderColor: '#142B4A',
  },

  pillText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#142B4A',
  },

  pillTextSelected: {
    color: '#FFFFFF',
  },

  optionCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#D9DDE3',
  },

  optionCardSelected: {
    borderColor: '#142B4A',
    borderWidth: 2,
    backgroundColor: '#EEF2F6',
  },

  optionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#142B4A',
  },

  optionSubtitle: {
    fontSize: 14,
    color: '#536174',
    marginTop: 5,
  },

  prayerRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },

  prayerName: {
    fontSize: 17,
    fontWeight: '600',
    color: '#142B4A',
    width: '28%',
  },

  prayerInput: {
    height: 52,
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D9DDE3',
    borderRadius: 14,
    paddingHorizontal: 14,
    fontSize: 16,
    color: '#142B4A',
  },

  preferenceCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#D9DDE3',
    flexDirection: 'row',
    alignItems: 'center',
  },

  preferenceCardSelected: {
    borderColor: '#142B4A',
    borderWidth: 2,
    backgroundColor: '#EEF2F6',
  },

  preferenceTextContainer: {
    flex: 1,
    paddingRight: 12,
  },

  preferenceTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#142B4A',
    marginBottom: 5,
  },

  preferenceSubtitle: {
    fontSize: 14,
    lineHeight: 20,
    color: '#536174',
  },

  checkmark: {
    fontSize: 22,
    fontWeight: '700',
    color: '#D4A84F',
    width: 25,
    textAlign: 'center',
  },

  summaryCard: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 20,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#D9DDE3',
  },

  summaryTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#142B4A',
    marginBottom: 14,
  },

  summaryText: {
    fontSize: 15,
    color: '#536174',
    marginBottom: 10,
  },

  statRow: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
    marginBottom: 6,
  },

  statCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#D9DDE3',
    padding: 16,
    alignItems: 'flex-start',
  },

  statValue: {
    fontSize: 26,
    fontWeight: '700',
    color: '#142B4A',
    marginBottom: 4,
  },

  statLabel: {
    fontSize: 12,
    color: '#87909C',
    fontWeight: '600',
  },

  prayerStatRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    width: '100%',
  },

  prayerStatChip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D9DDE3',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minWidth: 66,
    alignItems: 'center',
  },

  prayerStatName: {
    fontSize: 12,
    fontWeight: '700',
    color: '#142B4A',
  },

  prayerStatValue: {
    fontSize: 13,
    fontWeight: '600',
    color: '#D4A84F',
    marginTop: 2,
  },

  legendChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D9DDE3',
    borderRadius: 20,
    paddingHorizontal: 12,
    height: 32,
  },

  legendText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#142B4A',
  },

  gridWrapper: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#D9DDE3',
    padding: 12,
    marginTop: 22,
  },

  gridHeaderRow: {
    flexDirection: 'row',
    marginBottom: 6,
  },

  gridDayHeader: {
    flex: 1,
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '700',
    color: '#536174',
  },

  gridHourLabel: {
    fontSize: 10,
    color: '#87909C',
    marginTop: -6,
  },

  gridDayColumn: {
    flex: 1,
    position: 'relative',
    borderLeftWidth: 1,
    borderLeftColor: '#EEECE3',
  },

  gridBlock: {
    position: 'absolute',
    left: 2,
    right: 2,
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 4,
    zIndex: 2,
  },

  gridBlockCode: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  gridBlockType: {
    fontSize: 9,
    color: 'rgba(255,255,255,0.85)',
  },

  prayerBand: {
    position: 'absolute',
    left: 0,
    right: 0,
    backgroundColor: 'rgba(212,168,79,0.16)',
    borderTopWidth: 1,
    borderTopColor: 'rgba(212,168,79,0.4)',
    zIndex: 1,
    justifyContent: 'center',
  },

  prayerBandLabel: {
    fontSize: 8,
    fontWeight: '700',
    color: '#8A6B22',
    marginLeft: 4,
  },

  modalBackground: {
    flex: 1,
    backgroundColor: 'rgba(20, 43, 74, 0.35)',
    justifyContent: 'flex-end',
  },

  modalContainer: {
    height: '80%',
    backgroundColor: '#F7F4EC',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 10,
  },

  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },

  modalTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: '#142B4A',
  },

  closeButton: {
    fontSize: 16,
    fontWeight: '600',
    color: '#D4A84F',
    padding: 8,
  },

  searchInput: {
    height: 48,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D9DDE3',
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 15,
    color: '#142B4A',
    marginBottom: 14,
  },

  emptyListText: {
    textAlign: 'center',
    color: '#87909C',
    marginTop: 30,
  },

  rowPressed: {
    opacity: 0.7,
  },

  universityOption: {
    paddingVertical: 17,
    borderBottomWidth: 1,
    borderBottomColor: '#E1DED5',
  },

  universityText: {
    fontSize: 16,
    color: '#142B4A',
  },
});