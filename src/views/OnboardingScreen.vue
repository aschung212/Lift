<template>
  <div class="obScreen">
    <div class="obCard">
      <!-- Step indicator dots -->
      <div class="obDots" role="progressbar" :aria-valuenow="currentStep" aria-valuemin="1" aria-valuemax="2" :aria-label="`Step ${currentStep} of 2`">
        <span v-for="i in 2" :key="i" :class="['obDot', { obDotActive: i === currentStep }]"></span>
      </div>

      <!-- Step 1: Setup path -->
      <template v-if="step === 'setup'">
        <div class="obHero">
          <div class="obLogo">Logbook</div>
          <p class="obSubtitle">Strength tracking, quietly.</p>
          <p class="obFreeBadge">Unlimited exercises &amp; full history — free, no paywall.</p>
        </div>
        <p class="obTagline">How would you like to get started?</p>

        <div class="obOptions">
          <button
            class="obOption obOptionFeatured"
            @click="choosePath('starter')"
            aria-label="Popular Exercises — Pre-load 6 common lifts with tags, start logging in seconds"
          >
            <span class="obOptionIcon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="24" height="24">
                <rect x="2" y="10" width="4" height="4" rx="1"/>
                <rect x="18" y="10" width="4" height="4" rx="1"/>
                <rect x="5" y="8" width="3" height="8" rx="1"/>
                <rect x="16" y="8" width="3" height="8" rx="1"/>
                <line x1="8" y1="12" x2="16" y2="12"/>
              </svg>
            </span>
            <span class="obOptionText">
              <strong>Popular exercises</strong>
              <span>Pre-load 6 common lifts with tags — start logging in seconds.</span>
            </span>
          </button>

          <button
            class="obOption"
            @click="choosePath('empty')"
            aria-label="Start Empty — Add your own exercises from scratch"
          >
            <span class="obOptionIcon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="24" height="24">
                <line x1="12" y1="5" x2="12" y2="19"/>
                <line x1="5" y1="12" x2="19" y2="12"/>
              </svg>
            </span>
            <span class="obOptionText">
              <strong>Start empty</strong>
              <span>Add your own exercises from scratch.</span>
            </span>
          </button>

          <button
            class="obOption"
            @click="choosePath('explore')"
            aria-label="Explore First — See the app with sample data, clear it when you're ready"
          >
            <span class="obOptionIcon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="24" height="24">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
                <circle cx="12" cy="12" r="3"/>
              </svg>
            </span>
            <span class="obOptionText">
              <strong>Explore first</strong>
              <span>See the app with sample data — clear it when you're ready.</span>
            </span>
          </button>
        </div>
      </template>

      <!-- Step 2: Weekly goal -->
      <template v-else>
        <h1 class="obTitle">Set your weekly goal</h1>
        <p class="obSubtext">How many days a week do you plan to train? Meet it each week to build a streak.</p>
        <div class="obGoal">
          <div class="iosStepper">
            <button class="iosStepperBtn" @click="goal--" :disabled="goal <= MIN_WEEKLY_TARGET" aria-label="Decrease weekly goal">−</button>
            <span class="iosStepperValue">{{ goal }} day{{ goal !== 1 ? 's' : '' }}</span>
            <button class="iosStepperBtn" @click="goal++" :disabled="goal >= MAX_WEEKLY_TARGET" aria-label="Increase weekly goal">+</button>
          </div>
          <p class="obGoalHint">{{ goal >= MAX_WEEKLY_TARGET ? 'Rest days matter for recovery too.' : 'You can change this anytime in Settings.' }}</p>
        </div>
        <button class="obPrimary" @click="confirmGoal">Let's go</button>
        <button class="obSecondary" @click="skipGoal">Skip</button>
        <button class="obSecondary" @click="backToSetup">Back</button>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useWorkoutStore, type ExerciseInputMode } from '../stores/workout'
import { useBodyweightStore } from '../stores/bodyweight'
import { useProgressionStore } from '../stores/progression'
import { DEFAULT_WEEKLY_TARGET, MIN_WEEKLY_TARGET, MAX_WEEKLY_TARGET } from '../lib/weeklyTarget'
import { SAMPLE_DATA_KEY } from '../lib/sampleData'
import { useAnalytics } from '../composables/useAnalytics'

const emit = defineEmits<{ complete: []; started: [] }>()
const workoutStore = useWorkoutStore()
const bwStore = useBodyweightStore()
const progressionStore = useProgressionStore()
const { logEvent } = useAnalytics()

type OnboardingPath = 'empty' | 'starter' | 'explore'

const step = ref<'setup' | 'goal'>('setup')
const goal = ref(DEFAULT_WEEKLY_TARGET)
let onboardingStartMs = 0
let chosenPath: OnboardingPath | '' = ''

const currentStep = computed(() => (step.value === 'setup' ? 1 : 2))

const STARTER_EXERCISES: {
  name: string
  tags: string[]
  inputMode?: ExerciseInputMode
  barWeight?: number
}[] = [
  { name: 'Bench Press', tags: ['Push', 'Chest'], inputMode: 'plates', barWeight: 45 },
  { name: 'Squat', tags: ['Legs'], inputMode: 'plates', barWeight: 45 },
  { name: 'Deadlift', tags: ['Pull', 'Legs'], inputMode: 'plates', barWeight: 45 },
  { name: 'Overhead Press', tags: ['Push', 'Shoulders'], inputMode: 'plates', barWeight: 45 },
  { name: 'Barbell Row', tags: ['Pull', 'Back'], inputMode: 'plates', barWeight: 45 },
  { name: 'Pull-ups', tags: ['Pull', 'Back'] },
]

function daysAgo(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return d.toISOString().slice(0, 10)
}

const SAMPLE_SETS = [
  // Bench Press — ~365 days. Multiple sets per session, irregular schedule,
  // plateaus, deloads, bad days, missed weeks (vacation ~220 days ago)
  { exercise: 'Bench Press', sets: [
    // Beginner phase — learning form, conservative
    { weight: 95, reps: 8, date: daysAgo(358) }, { weight: 95, reps: 8, date: daysAgo(358) }, { weight: 95, reps: 6, date: daysAgo(358) },
    { weight: 95, reps: 10, date: daysAgo(351) }, { weight: 95, reps: 8, date: daysAgo(351) },
    { weight: 105, reps: 6, date: daysAgo(344) }, { weight: 95, reps: 10, date: daysAgo(344) },
    { weight: 105, reps: 7, date: daysAgo(337) }, { weight: 105, reps: 6, date: daysAgo(337) },
    { weight: 105, reps: 8, date: daysAgo(330) }, { weight: 105, reps: 8, date: daysAgo(330) }, { weight: 95, reps: 12, date: daysAgo(330) },
    // Starting to push — novice gains
    { weight: 115, reps: 5, date: daysAgo(319) }, { weight: 105, reps: 8, date: daysAgo(319) }, { weight: 105, reps: 7, date: daysAgo(319) },
    { weight: 115, reps: 6, date: daysAgo(312) }, { weight: 115, reps: 5, date: daysAgo(312) },
    { weight: 115, reps: 5, date: daysAgo(305) }, { weight: 115, reps: 4, date: daysAgo(305) }, // bad day
    { weight: 115, reps: 7, date: daysAgo(298) }, { weight: 115, reps: 6, date: daysAgo(298) }, { weight: 105, reps: 10, date: daysAgo(298) },
    { weight: 125, reps: 4, date: daysAgo(291) }, { weight: 115, reps: 8, date: daysAgo(291) },
    { weight: 125, reps: 5, date: daysAgo(284) }, { weight: 125, reps: 5, date: daysAgo(284) }, { weight: 115, reps: 8, date: daysAgo(284) },
    // Deload week
    { weight: 95, reps: 10, date: daysAgo(277) }, { weight: 95, reps: 10, date: daysAgo(277) },
    // Building back up
    { weight: 125, reps: 6, date: daysAgo(270) }, { weight: 125, reps: 6, date: daysAgo(270) }, { weight: 115, reps: 10, date: daysAgo(270) },
    { weight: 135, reps: 3, date: daysAgo(263) }, { weight: 125, reps: 8, date: daysAgo(263) },
    { weight: 135, reps: 4, date: daysAgo(256) }, { weight: 135, reps: 4, date: daysAgo(256) }, { weight: 125, reps: 8, date: daysAgo(256) },
    { weight: 135, reps: 5, date: daysAgo(249) }, { weight: 135, reps: 5, date: daysAgo(249) },
    { weight: 135, reps: 5, date: daysAgo(242) }, { weight: 135, reps: 4, date: daysAgo(242) }, { weight: 125, reps: 10, date: daysAgo(242) },
    // Vacation gap — no training for ~2 weeks
    // Back from vacation, lost some strength
    { weight: 125, reps: 6, date: daysAgo(222) }, { weight: 125, reps: 5, date: daysAgo(222) },
    { weight: 135, reps: 4, date: daysAgo(215) }, { weight: 125, reps: 8, date: daysAgo(215) },
    { weight: 135, reps: 5, date: daysAgo(208) }, { weight: 135, reps: 5, date: daysAgo(208) }, { weight: 125, reps: 8, date: daysAgo(208) },
    // Plateau at 135 — stuck for weeks
    { weight: 135, reps: 6, date: daysAgo(201) }, { weight: 135, reps: 5, date: daysAgo(201) },
    { weight: 145, reps: 3, date: daysAgo(194) }, { weight: 135, reps: 6, date: daysAgo(194) },
    { weight: 145, reps: 3, date: daysAgo(187) }, { weight: 135, reps: 7, date: daysAgo(187) },
    { weight: 135, reps: 8, date: daysAgo(180) }, { weight: 135, reps: 6, date: daysAgo(180) },
    { weight: 145, reps: 4, date: daysAgo(173) }, { weight: 145, reps: 3, date: daysAgo(173) },
    // Breakthrough
    { weight: 145, reps: 5, date: daysAgo(166) }, { weight: 145, reps: 5, date: daysAgo(166) }, { weight: 135, reps: 8, date: daysAgo(166) },
    { weight: 155, reps: 3, date: daysAgo(159) }, { weight: 145, reps: 6, date: daysAgo(159) },
    { weight: 145, reps: 6, date: daysAgo(152) }, { weight: 145, reps: 6, date: daysAgo(152) },
    { weight: 155, reps: 4, date: daysAgo(145) }, { weight: 145, reps: 8, date: daysAgo(145) },
    // Deload
    { weight: 115, reps: 10, date: daysAgo(138) }, { weight: 115, reps: 10, date: daysAgo(138) },
    // Peak phase
    { weight: 155, reps: 5, date: daysAgo(131) }, { weight: 155, reps: 4, date: daysAgo(131) }, { weight: 145, reps: 8, date: daysAgo(131) },
    { weight: 155, reps: 5, date: daysAgo(124) }, { weight: 155, reps: 5, date: daysAgo(124) },
    { weight: 165, reps: 3, date: daysAgo(117) }, { weight: 155, reps: 6, date: daysAgo(117) },
    { weight: 165, reps: 4, date: daysAgo(110) }, { weight: 155, reps: 7, date: daysAgo(110) }, { weight: 145, reps: 10, date: daysAgo(110) },
    // Missed a week (sick)
    { weight: 155, reps: 5, date: daysAgo(96) }, { weight: 155, reps: 4, date: daysAgo(96) },
    { weight: 165, reps: 4, date: daysAgo(89) }, { weight: 165, reps: 3, date: daysAgo(89) }, { weight: 155, reps: 6, date: daysAgo(89) },
    { weight: 165, reps: 5, date: daysAgo(82) }, { weight: 155, reps: 8, date: daysAgo(82) },
    { weight: 175, reps: 3, date: daysAgo(75) }, { weight: 165, reps: 5, date: daysAgo(75) },
    { weight: 165, reps: 5, date: daysAgo(68) }, { weight: 165, reps: 5, date: daysAgo(68) }, { weight: 155, reps: 8, date: daysAgo(68) },
    { weight: 175, reps: 3, date: daysAgo(61) }, { weight: 175, reps: 2, date: daysAgo(61) }, // grinder
    { weight: 165, reps: 6, date: daysAgo(54) }, { weight: 165, reps: 6, date: daysAgo(54) },
    { weight: 175, reps: 4, date: daysAgo(47) }, { weight: 165, reps: 7, date: daysAgo(47) },
    // Recent — hitting new PRs
    { weight: 185, reps: 2, date: daysAgo(40) }, { weight: 175, reps: 5, date: daysAgo(40) }, { weight: 155, reps: 10, date: daysAgo(40) },
    { weight: 175, reps: 5, date: daysAgo(33) }, { weight: 175, reps: 4, date: daysAgo(33) },
    { weight: 185, reps: 3, date: daysAgo(26) }, { weight: 175, reps: 5, date: daysAgo(26) }, { weight: 165, reps: 8, date: daysAgo(26) },
    { weight: 175, reps: 6, date: daysAgo(19) }, { weight: 175, reps: 5, date: daysAgo(19) },
    { weight: 185, reps: 3, date: daysAgo(12) }, { weight: 185, reps: 3, date: daysAgo(12) }, { weight: 165, reps: 8, date: daysAgo(12) },
    { weight: 195, reps: 2, date: daysAgo(5) }, { weight: 185, reps: 4, date: daysAgo(5) }, { weight: 175, reps: 6, date: daysAgo(5) },
  ]},
  // Squat — ~365 days, trains 2x/week, some sessions with 3-4 sets
  { exercise: 'Squat', sets: [
    { weight: 115, reps: 8, date: daysAgo(356) }, { weight: 115, reps: 8, date: daysAgo(356) },
    { weight: 135, reps: 5, date: daysAgo(349) }, { weight: 115, reps: 10, date: daysAgo(349) },
    { weight: 135, reps: 6, date: daysAgo(340) }, { weight: 135, reps: 5, date: daysAgo(340) },
    { weight: 135, reps: 8, date: daysAgo(333) }, { weight: 135, reps: 7, date: daysAgo(333) }, { weight: 115, reps: 12, date: daysAgo(333) },
    { weight: 155, reps: 5, date: daysAgo(326) }, { weight: 145, reps: 6, date: daysAgo(326) },
    { weight: 155, reps: 5, date: daysAgo(319) }, { weight: 155, reps: 4, date: daysAgo(319) },
    { weight: 155, reps: 6, date: daysAgo(312) }, { weight: 155, reps: 6, date: daysAgo(312) }, { weight: 135, reps: 10, date: daysAgo(312) },
    { weight: 165, reps: 4, date: daysAgo(298) }, { weight: 155, reps: 6, date: daysAgo(298) },
    { weight: 165, reps: 5, date: daysAgo(291) }, { weight: 165, reps: 4, date: daysAgo(291) },
    // Deload
    { weight: 135, reps: 8, date: daysAgo(284) },
    { weight: 175, reps: 4, date: daysAgo(270) }, { weight: 165, reps: 6, date: daysAgo(270) },
    { weight: 175, reps: 5, date: daysAgo(263) }, { weight: 175, reps: 4, date: daysAgo(263) }, { weight: 155, reps: 8, date: daysAgo(263) },
    { weight: 185, reps: 3, date: daysAgo(249) }, { weight: 175, reps: 5, date: daysAgo(249) },
    { weight: 185, reps: 4, date: daysAgo(242) }, { weight: 175, reps: 6, date: daysAgo(242) },
    // Plateau
    { weight: 185, reps: 4, date: daysAgo(228) }, { weight: 185, reps: 3, date: daysAgo(228) },
    { weight: 185, reps: 4, date: daysAgo(221) }, { weight: 185, reps: 4, date: daysAgo(221) },
    { weight: 195, reps: 2, date: daysAgo(214) }, { weight: 185, reps: 5, date: daysAgo(214) },
    { weight: 185, reps: 5, date: daysAgo(207) }, { weight: 185, reps: 5, date: daysAgo(207) }, { weight: 165, reps: 10, date: daysAgo(207) },
    { weight: 195, reps: 3, date: daysAgo(193) }, { weight: 185, reps: 6, date: daysAgo(193) },
    { weight: 195, reps: 4, date: daysAgo(186) }, { weight: 195, reps: 3, date: daysAgo(186) },
    { weight: 205, reps: 3, date: daysAgo(172) }, { weight: 195, reps: 5, date: daysAgo(172) }, { weight: 185, reps: 6, date: daysAgo(172) },
    { weight: 195, reps: 5, date: daysAgo(165) }, { weight: 195, reps: 5, date: daysAgo(165) },
    // Deload
    { weight: 155, reps: 8, date: daysAgo(158) },
    { weight: 205, reps: 4, date: daysAgo(145) }, { weight: 195, reps: 6, date: daysAgo(145) },
    { weight: 205, reps: 4, date: daysAgo(138) }, { weight: 205, reps: 3, date: daysAgo(138) }, { weight: 185, reps: 8, date: daysAgo(138) },
    { weight: 215, reps: 3, date: daysAgo(124) }, { weight: 205, reps: 5, date: daysAgo(124) },
    { weight: 205, reps: 5, date: daysAgo(117) }, { weight: 205, reps: 5, date: daysAgo(117) },
    { weight: 215, reps: 3, date: daysAgo(103) }, { weight: 215, reps: 2, date: daysAgo(103) }, { weight: 195, reps: 6, date: daysAgo(103) },
    { weight: 215, reps: 4, date: daysAgo(96) }, { weight: 205, reps: 6, date: daysAgo(96) },
    { weight: 225, reps: 2, date: daysAgo(82) }, { weight: 215, reps: 4, date: daysAgo(82) },
    { weight: 215, reps: 5, date: daysAgo(75) }, { weight: 215, reps: 4, date: daysAgo(75) }, { weight: 195, reps: 8, date: daysAgo(75) },
    { weight: 225, reps: 3, date: daysAgo(61) }, { weight: 215, reps: 5, date: daysAgo(61) },
    { weight: 225, reps: 3, date: daysAgo(54) }, { weight: 225, reps: 3, date: daysAgo(54) }, { weight: 205, reps: 7, date: daysAgo(54) },
    { weight: 235, reps: 2, date: daysAgo(40) }, { weight: 225, reps: 4, date: daysAgo(40) },
    { weight: 225, reps: 5, date: daysAgo(33) }, { weight: 225, reps: 4, date: daysAgo(33) }, { weight: 205, reps: 8, date: daysAgo(33) },
    { weight: 245, reps: 2, date: daysAgo(19) }, { weight: 235, reps: 3, date: daysAgo(19) },
    { weight: 235, reps: 4, date: daysAgo(12) }, { weight: 225, reps: 5, date: daysAgo(12) }, { weight: 205, reps: 8, date: daysAgo(12) },
    { weight: 245, reps: 3, date: daysAgo(5) }, { weight: 235, reps: 4, date: daysAgo(5) },
  ]},
  // Deadlift — trains 1x/week, heavy singles and doubles mixed with volume
  { exercise: 'Deadlift', sets: [
    { weight: 155, reps: 5, date: daysAgo(352) }, { weight: 155, reps: 5, date: daysAgo(352) },
    { weight: 185, reps: 3, date: daysAgo(338) }, { weight: 165, reps: 6, date: daysAgo(338) },
    { weight: 185, reps: 4, date: daysAgo(324) }, { weight: 185, reps: 3, date: daysAgo(324) },
    { weight: 205, reps: 2, date: daysAgo(310) }, { weight: 185, reps: 5, date: daysAgo(310) },
    { weight: 205, reps: 3, date: daysAgo(296) }, { weight: 205, reps: 3, date: daysAgo(296) }, { weight: 185, reps: 6, date: daysAgo(296) },
    { weight: 215, reps: 2, date: daysAgo(282) }, { weight: 205, reps: 4, date: daysAgo(282) },
    { weight: 225, reps: 1, date: daysAgo(268) }, { weight: 205, reps: 5, date: daysAgo(268) }, // first 225
    { weight: 225, reps: 2, date: daysAgo(254) }, { weight: 215, reps: 4, date: daysAgo(254) },
    { weight: 225, reps: 3, date: daysAgo(240) }, { weight: 225, reps: 2, date: daysAgo(240) },
    // Tweak — took 2 weeks easy
    { weight: 185, reps: 5, date: daysAgo(219) }, { weight: 185, reps: 5, date: daysAgo(219) },
    { weight: 225, reps: 2, date: daysAgo(205) }, { weight: 205, reps: 5, date: daysAgo(205) },
    { weight: 235, reps: 2, date: daysAgo(191) }, { weight: 225, reps: 3, date: daysAgo(191) },
    { weight: 245, reps: 1, date: daysAgo(177) }, { weight: 225, reps: 4, date: daysAgo(177) }, { weight: 205, reps: 6, date: daysAgo(177) },
    { weight: 245, reps: 2, date: daysAgo(163) }, { weight: 235, reps: 3, date: daysAgo(163) },
    { weight: 255, reps: 1, date: daysAgo(149) }, { weight: 245, reps: 2, date: daysAgo(149) },
    { weight: 245, reps: 3, date: daysAgo(135) }, { weight: 235, reps: 4, date: daysAgo(135) }, { weight: 215, reps: 6, date: daysAgo(135) },
    { weight: 255, reps: 2, date: daysAgo(121) }, { weight: 245, reps: 3, date: daysAgo(121) },
    { weight: 265, reps: 1, date: daysAgo(107) }, { weight: 255, reps: 2, date: daysAgo(107) },
    { weight: 255, reps: 3, date: daysAgo(93) }, { weight: 245, reps: 4, date: daysAgo(93) }, { weight: 225, reps: 6, date: daysAgo(93) },
    { weight: 275, reps: 1, date: daysAgo(79) }, { weight: 265, reps: 2, date: daysAgo(79) },
    { weight: 275, reps: 2, date: daysAgo(65) }, { weight: 255, reps: 4, date: daysAgo(65) },
    { weight: 285, reps: 1, date: daysAgo(51) }, { weight: 275, reps: 2, date: daysAgo(51) }, { weight: 245, reps: 5, date: daysAgo(51) },
    { weight: 275, reps: 3, date: daysAgo(37) }, { weight: 265, reps: 3, date: daysAgo(37) },
    { weight: 295, reps: 1, date: daysAgo(23) }, { weight: 275, reps: 3, date: daysAgo(23) }, { weight: 255, reps: 5, date: daysAgo(23) },
    { weight: 285, reps: 2, date: daysAgo(9) }, { weight: 275, reps: 3, date: daysAgo(9) },
    { weight: 305, reps: 1, date: daysAgo(2) }, { weight: 285, reps: 2, date: daysAgo(2) },
  ]},
  // Overhead Press — slowest progression, most frustrating plateau
  { exercise: 'Overhead Press', sets: [
    { weight: 45, reps: 10, date: daysAgo(345) }, { weight: 45, reps: 10, date: daysAgo(345) },
    { weight: 55, reps: 8, date: daysAgo(331) }, { weight: 55, reps: 7, date: daysAgo(331) },
    { weight: 55, reps: 8, date: daysAgo(317) }, { weight: 55, reps: 8, date: daysAgo(317) }, { weight: 45, reps: 12, date: daysAgo(317) },
    { weight: 65, reps: 5, date: daysAgo(303) }, { weight: 55, reps: 10, date: daysAgo(303) },
    { weight: 65, reps: 6, date: daysAgo(289) }, { weight: 65, reps: 5, date: daysAgo(289) },
    { weight: 65, reps: 6, date: daysAgo(275) }, { weight: 65, reps: 6, date: daysAgo(275) }, { weight: 55, reps: 10, date: daysAgo(275) },
    { weight: 75, reps: 3, date: daysAgo(261) }, { weight: 65, reps: 8, date: daysAgo(261) },
    { weight: 75, reps: 4, date: daysAgo(247) }, { weight: 65, reps: 8, date: daysAgo(247) },
    // Stuck at 75 for months
    { weight: 75, reps: 4, date: daysAgo(233) }, { weight: 75, reps: 3, date: daysAgo(233) },
    { weight: 75, reps: 5, date: daysAgo(219) }, { weight: 75, reps: 4, date: daysAgo(219) },
    { weight: 75, reps: 5, date: daysAgo(205) }, { weight: 75, reps: 5, date: daysAgo(205) }, { weight: 65, reps: 8, date: daysAgo(205) },
    { weight: 80, reps: 3, date: daysAgo(191) }, { weight: 75, reps: 6, date: daysAgo(191) },
    { weight: 75, reps: 6, date: daysAgo(177) }, { weight: 75, reps: 5, date: daysAgo(177) },
    { weight: 80, reps: 4, date: daysAgo(163) }, { weight: 75, reps: 6, date: daysAgo(163) },
    { weight: 85, reps: 3, date: daysAgo(149) }, { weight: 80, reps: 5, date: daysAgo(149) }, { weight: 65, reps: 10, date: daysAgo(149) },
    { weight: 85, reps: 4, date: daysAgo(135) }, { weight: 85, reps: 3, date: daysAgo(135) },
    { weight: 85, reps: 5, date: daysAgo(121) }, { weight: 85, reps: 4, date: daysAgo(121) },
    { weight: 90, reps: 3, date: daysAgo(107) }, { weight: 85, reps: 5, date: daysAgo(107) },
    { weight: 85, reps: 6, date: daysAgo(93) }, { weight: 85, reps: 5, date: daysAgo(93) }, { weight: 75, reps: 8, date: daysAgo(93) },
    { weight: 95, reps: 3, date: daysAgo(79) }, { weight: 85, reps: 6, date: daysAgo(79) },
    { weight: 95, reps: 3, date: daysAgo(65) }, { weight: 95, reps: 2, date: daysAgo(65) },
    { weight: 95, reps: 4, date: daysAgo(51) }, { weight: 85, reps: 7, date: daysAgo(51) }, { weight: 75, reps: 10, date: daysAgo(51) },
    { weight: 100, reps: 2, date: daysAgo(37) }, { weight: 95, reps: 4, date: daysAgo(37) },
    { weight: 95, reps: 5, date: daysAgo(23) }, { weight: 95, reps: 5, date: daysAgo(23) }, { weight: 85, reps: 8, date: daysAgo(23) },
    { weight: 105, reps: 2, date: daysAgo(9) }, { weight: 95, reps: 5, date: daysAgo(9) },
    { weight: 100, reps: 4, date: daysAgo(2) }, { weight: 95, reps: 6, date: daysAgo(2) },
  ]},
  // Barbell Row — inconsistent frequency, sometimes 2x/week, sometimes skipped
  { exercise: 'Barbell Row', sets: [
    { weight: 75, reps: 8, date: daysAgo(342) }, { weight: 75, reps: 8, date: daysAgo(342) },
    { weight: 85, reps: 6, date: daysAgo(328) }, { weight: 75, reps: 10, date: daysAgo(328) },
    { weight: 95, reps: 5, date: daysAgo(314) }, { weight: 85, reps: 8, date: daysAgo(314) },
    { weight: 95, reps: 6, date: daysAgo(300) }, { weight: 95, reps: 5, date: daysAgo(300) }, { weight: 85, reps: 8, date: daysAgo(300) },
    { weight: 95, reps: 8, date: daysAgo(279) }, { weight: 95, reps: 7, date: daysAgo(279) },
    { weight: 105, reps: 5, date: daysAgo(265) }, { weight: 95, reps: 8, date: daysAgo(265) },
    { weight: 105, reps: 6, date: daysAgo(251) }, { weight: 105, reps: 5, date: daysAgo(251) },
    { weight: 115, reps: 4, date: daysAgo(237) }, { weight: 105, reps: 7, date: daysAgo(237) }, { weight: 95, reps: 10, date: daysAgo(237) },
    // Skipped a few weeks
    { weight: 105, reps: 6, date: daysAgo(209) }, { weight: 105, reps: 6, date: daysAgo(209) },
    { weight: 115, reps: 5, date: daysAgo(195) }, { weight: 115, reps: 4, date: daysAgo(195) },
    { weight: 115, reps: 5, date: daysAgo(181) }, { weight: 115, reps: 5, date: daysAgo(181) }, { weight: 105, reps: 8, date: daysAgo(181) },
    { weight: 125, reps: 4, date: daysAgo(167) }, { weight: 115, reps: 6, date: daysAgo(167) },
    { weight: 125, reps: 5, date: daysAgo(146) }, { weight: 125, reps: 4, date: daysAgo(146) },
    { weight: 125, reps: 5, date: daysAgo(132) }, { weight: 125, reps: 5, date: daysAgo(132) }, { weight: 115, reps: 8, date: daysAgo(132) },
    { weight: 135, reps: 4, date: daysAgo(118) }, { weight: 125, reps: 6, date: daysAgo(118) },
    { weight: 135, reps: 4, date: daysAgo(104) }, { weight: 135, reps: 3, date: daysAgo(104) },
    { weight: 135, reps: 5, date: daysAgo(83) }, { weight: 125, reps: 8, date: daysAgo(83) }, { weight: 115, reps: 10, date: daysAgo(83) },
    { weight: 145, reps: 3, date: daysAgo(69) }, { weight: 135, reps: 5, date: daysAgo(69) },
    { weight: 145, reps: 4, date: daysAgo(48) }, { weight: 135, reps: 6, date: daysAgo(48) },
    { weight: 145, reps: 5, date: daysAgo(34) }, { weight: 145, reps: 4, date: daysAgo(34) }, { weight: 135, reps: 8, date: daysAgo(34) },
    { weight: 155, reps: 3, date: daysAgo(20) }, { weight: 145, reps: 5, date: daysAgo(20) },
    { weight: 155, reps: 4, date: daysAgo(6) }, { weight: 145, reps: 6, date: daysAgo(6) }, { weight: 135, reps: 8, date: daysAgo(6) },
  ]},
]

const SAMPLE_WEIGHTS = [
  // ~365 days. Irregular frequency — sometimes daily, sometimes skips days.
  // Bulk: 168 → 191 with water weight spikes, holiday bloat, missed weigh-ins
  // Cut: 188 → 172 with stalls, refeed bumps, and inconsistent drops
  { weight: 168.0, date: daysAgo(362) },
  { weight: 169.5, date: daysAgo(358) }, // water weight from creatine start
  { weight: 168.5, date: daysAgo(355) },
  { weight: 169.0, date: daysAgo(349) },
  { weight: 170.0, date: daysAgo(344) },
  { weight: 169.5, date: daysAgo(340) },
  { weight: 170.5, date: daysAgo(333) },
  { weight: 171.5, date: daysAgo(328) },
  { weight: 170.5, date: daysAgo(323) }, // dropped after stomach bug
  { weight: 171.0, date: daysAgo(318) },
  { weight: 172.5, date: daysAgo(312) },
  { weight: 173.0, date: daysAgo(305) },
  { weight: 172.5, date: daysAgo(300) },
  { weight: 174.0, date: daysAgo(294) },
  { weight: 175.0, date: daysAgo(287) },
  { weight: 174.5, date: daysAgo(282) },
  { weight: 175.5, date: daysAgo(275) },
  { weight: 176.0, date: daysAgo(270) },
  { weight: 177.5, date: daysAgo(263) }, // post-holiday bloat
  { weight: 176.0, date: daysAgo(260) }, // settled back down
  { weight: 176.5, date: daysAgo(254) },
  { weight: 177.0, date: daysAgo(248) },
  { weight: 178.0, date: daysAgo(241) },
  { weight: 178.5, date: daysAgo(235) },
  { weight: 179.0, date: daysAgo(228) },
  { weight: 179.5, date: daysAgo(222) },
  { weight: 180.5, date: daysAgo(215) },
  { weight: 180.0, date: daysAgo(210) },
  { weight: 181.0, date: daysAgo(203) },
  { weight: 182.0, date: daysAgo(196) },
  { weight: 181.5, date: daysAgo(191) },
  { weight: 183.0, date: daysAgo(184) },
  { weight: 184.0, date: daysAgo(177) },
  { weight: 184.5, date: daysAgo(170) },
  { weight: 185.5, date: daysAgo(163) },
  { weight: 185.0, date: daysAgo(158) },
  { weight: 186.5, date: daysAgo(151) },
  { weight: 187.0, date: daysAgo(145) },
  { weight: 188.0, date: daysAgo(138) },
  { weight: 189.5, date: daysAgo(131) }, // all-time high territory
  { weight: 191.0, date: daysAgo(126) }, // post-birthday weekend
  { weight: 189.0, date: daysAgo(123) },
  { weight: 188.0, date: daysAgo(120) }, // decided to start cutting
  // Cut phase — messier, with stalls and refeed days
  { weight: 188.5, date: daysAgo(117) }, // water weight up first week
  { weight: 187.0, date: daysAgo(113) },
  { weight: 186.5, date: daysAgo(110) },
  { weight: 187.5, date: daysAgo(107) }, // refeed day spike
  { weight: 186.0, date: daysAgo(103) },
  { weight: 185.0, date: daysAgo(99) },
  { weight: 185.5, date: daysAgo(96) },
  { weight: 184.5, date: daysAgo(92) },
  { weight: 184.0, date: daysAgo(88) },
  { weight: 184.5, date: daysAgo(85) },
  { weight: 183.5, date: daysAgo(81) },
  { weight: 183.0, date: daysAgo(77) },
  { weight: 184.0, date: daysAgo(74) }, // weekend sodium
  { weight: 182.5, date: daysAgo(70) },
  { weight: 182.0, date: daysAgo(66) },
  // Stall — same weight for 2 weeks
  { weight: 182.0, date: daysAgo(62) },
  { weight: 182.5, date: daysAgo(59) },
  { weight: 182.0, date: daysAgo(55) },
  { weight: 181.5, date: daysAgo(52) },
  // Whoosh effect — sudden drop
  { weight: 180.0, date: daysAgo(48) },
  { weight: 179.5, date: daysAgo(45) },
  { weight: 180.0, date: daysAgo(41) },
  { weight: 179.0, date: daysAgo(38) },
  { weight: 178.0, date: daysAgo(34) },
  { weight: 178.5, date: daysAgo(31) }, // missed a few days
  { weight: 177.0, date: daysAgo(27) },
  { weight: 176.5, date: daysAgo(24) },
  { weight: 177.0, date: daysAgo(21) },
  { weight: 176.0, date: daysAgo(17) },
  { weight: 175.0, date: daysAgo(14) },
  { weight: 175.5, date: daysAgo(11) },
  { weight: 174.0, date: daysAgo(8) },
  { weight: 174.5, date: daysAgo(6) },
  { weight: 173.0, date: daysAgo(3) },
  { weight: 172.5, date: daysAgo(1) },
]

/**
 * The single commit point for the whole flow (#1461).
 *
 * Every write the chosen path promises happens HERE, not on the tap that chose
 * it. The goal step never displays the seeded data, so there is nothing to gain by
 * writing early — and writing early is exactly what made the choice
 * irreversible: a mis-tap on "Popular exercises" left 6 exercises already
 * pushed to Supabase, with no way back to reconsider "Start empty". Deferring
 * means Back has nothing to undo (no deletes, no tombstones, no server churn),
 * and a flow abandoned mid-way leaves the account as untouched as it started.
 */
function finish() {
  if (chosenPath === 'starter') seedStarterExercises()
  else if (chosenPath === 'explore') seedSampleData()

  localStorage.setItem('onboarding-complete', 'true')
  if (chosenPath === 'explore') {
    localStorage.setItem(SAMPLE_DATA_KEY, 'true')
  }
  emit('complete')
}

function onboardingDurationMs(): number {
  return onboardingStartMs ? Date.now() - onboardingStartMs : 0
}

function confirmGoal() {
  progressionStore.setInitialWeeklyTarget(goal.value)
  logEvent('onboarding_step', { step: 'goal_done', goal: goal.value })
  logEvent('onboarding_complete', { path: chosenPath, goal: goal.value, durationMs: onboardingDurationMs() })
  finish()
}

/** Leaves the store's default goal in place. */
function skipGoal() {
  logEvent('onboarding_step', { step: 'skip', from: 'goal' })
  logEvent('onboarding_complete', { path: chosenPath, goal: 0, durationMs: onboardingDurationMs(), skipped: true })
  finish()
}

/**
 * Return to the path choice. Nothing has been written yet (see `finish`), so
 * this only has to forget which path was picked; re-tapping a different one
 * seeds that one instead.
 */
function backToSetup() {
  logEvent('onboarding_step', { step: 'back', from: 'goal' })
  chosenPath = ''
  step.value = 'setup'
}

function choosePath(path: OnboardingPath) {
  // Measured from the FIRST choice: with Back in play the user can re-enter the
  // flow, and restarting the clock there would report onboarding as faster than
  // it was.
  if (!onboardingStartMs) onboardingStartMs = Date.now()
  chosenPath = path
  logEvent('onboarding_choice', { choice: path })
  logEvent('onboarding_step', { step: 'choice', value: path })
  emit('started')
  step.value = 'goal'
}

function seedStarterExercises() {
  for (const ex of STARTER_EXERCISES) {
    const id = workoutStore.addExercise(ex.name, ex.tags)
    if (id && ex.inputMode) {
      workoutStore.setExerciseInputMode(id, ex.inputMode)
    }
  }
}

const noSync = { sync: false }

/** Apply plate calculator config to an exercise without triggering sync. */
function applyPlateConfig(id: string, starter: typeof STARTER_EXERCISES[number]) {
  if (!starter.inputMode) return
  const exercise = workoutStore.exercises?.find(e => e.id === id)
  if (!exercise) return
  exercise.inputMode = starter.inputMode
  if (starter.barWeight != null) exercise.barWeight = starter.barWeight
}

function seedSampleData() {
  // Add exercises with sample sets — skip Supabase sync for sample data (MAS-197)
  for (const group of SAMPLE_SETS) {
    const starter = STARTER_EXERCISES.find(e => e.name === group.exercise)
    const id = workoutStore.addExercise(group.exercise, starter?.tags || [], noSync)
    if (!id) continue
    if (starter) applyPlateConfig(id, starter)
    for (const set of group.sets) {
      workoutStore.logSet(id, set.weight, set.reps, set.date, noSync)
    }
  }
  // Add remaining starter exercises without sets
  for (const ex of STARTER_EXERCISES) {
    if (!SAMPLE_SETS.find(g => g.exercise === ex.name)) {
      const id = workoutStore.addExercise(ex.name, ex.tags, noSync)
      if (id) applyPlateConfig(id, ex)
    }
  }
  // Add sample bodyweight entries
  for (const entry of SAMPLE_WEIGHTS) {
    bwStore.addEntry(entry.weight, entry.date, noSync)
  }
}
</script>

<style scoped>
.obDots {
  display: flex;
  justify-content: center;
  gap: 8px;
  margin-bottom: 24px;
}

.obDot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text-muted, rgba(255,255,255,0.2));
  transition: background 0.2s, transform 0.2s;
}

.obDotActive {
  background: var(--accent);
  transform: scale(1.25);
}

.obScreen {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 80svh;
  padding: 24px 16px calc(24px + env(safe-area-inset-bottom, 0px));
  background:
    radial-gradient(ellipse 70% 55% at 15% 10%, var(--accent-subtle, rgba(212,175,55,0.08)) 0%, transparent 65%),
    radial-gradient(ellipse 55% 45% at 85% 80%, var(--accent-subtle, rgba(212,175,55,0.06)) 0%, transparent 65%);
}

.obCard {
  width: 100%;
  max-width: 360px;
  text-align: center;
}

.obHero {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  margin-bottom: 32px;
}

.obLogo {
  font-family: -apple-system, 'SF Pro Display', 'Inter', system-ui, sans-serif;
  font-size: 4.5rem;
  font-weight: 800;
  line-height: 1;
  letter-spacing: -0.035em;
  color: var(--accent);
}

.obSubtitle {
  font-size: var(--font-callout, 14px);
  font-weight: 500;
  color: var(--text-secondary);
  line-height: 1.4;
  margin: 0;
}

/*
 * Honest positioning callout (LIFT-1028): unlike Strong/Hevy/Alpha Progression,
 * Logbook caps neither exercises nor history behind a subscription. Surfaced as a
 * subtle accent pill so it reads as reassurance, not a sales pitch.
 */
.obFreeBadge {
  align-self: center;
  max-width: 100%;
  font-size: var(--font-footnote, 13px);
  font-weight: 600;
  color: var(--accent);
  background: var(--accent-subtle, rgba(212,175,55,0.12));
  border: 1px solid var(--accent-subtle, rgba(212,175,55,0.20));
  border-radius: 999px;
  padding: 8px 16px;
  margin: 4px 0 0;
  line-height: 1.3;
}

.obTagline {
  font-size: var(--font-callout, 14px);
  color: var(--text-muted);
  margin-bottom: 16px;
  line-height: 1.5;
}

.obOptions {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.obOption {
  display: flex;
  align-items: center;
  gap: 16px;
  width: 100%;
  padding: 16px;
  min-height: 72px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-strong);
  border-radius: 16px;
  cursor: pointer;
  font-family: inherit;
  text-align: left;
  color: var(--text-primary);
  transition: border-color 0.15s, background 0.15s, transform 0.1s;
}

.obOption:active {
  transform: scale(0.98);
  opacity: 0.85;
}

/* "Recommended" path — same card chrome with a gold glow + gold border. */
.obOptionFeatured {
  border-color: var(--accent);
  box-shadow:
    0 0 0 1px var(--accent),
    0 4px 24px var(--accent-subtle, rgba(212,175,55,0.18));
}

.obOptionFeatured .obOptionIcon {
  background: var(--accent);
  color: var(--text-on-accent, var(--bg-primary));
  box-shadow: 0 2px 12px var(--accent-subtle, rgba(212,175,55,0.35));
}

.obOptionIcon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  background: var(--bg-secondary);
  color: var(--accent);
  border-radius: 12px;
  border: 1px solid var(--border);
}

.obOptionText {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  flex: 1;
}

.obOptionText strong {
  font-size: var(--font-callout);
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.2;
}

.obOptionText span {
  font-size: var(--font-footnote);
  color: var(--text-secondary);
  line-height: 1.4;
}

.obTitle {
  font-size: var(--font-title3);
  font-weight: 700;
  color: var(--text-primary);
  margin: 0 0 8px;
}

.obSubtext {
  font-size: var(--font-callout);
  color: var(--text-secondary);
  line-height: 1.5;
  margin: 0 0 24px;
}

.obGoal {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-bottom: 24px;
}

.obGoalHint {
  font-size: var(--font-footnote);
  color: var(--text-muted);
  line-height: 1.4;
  margin: 12px 0 0;
}

.obPrimary,
.obSecondary {
  width: 100%;
  padding: 12px;
  min-height: 44px;
  border: none;
  font-size: var(--font-callout);
  font-family: inherit;
  cursor: pointer;
}

.obPrimary {
  background: var(--accent);
  color: var(--text-on-accent);
  border-radius: 12px;
  font-weight: 600;
}

.obSecondary {
  margin-top: 8px;
  background: none;
  color: var(--text-secondary);
  font-weight: 500;
}
</style>
