<template>
  <!-- Main card -->
  <div class="wtCard">
    <!-- iOS-style large title + stats subtitle (matches screens/03-workouts.png) -->
    <header class="wtPageHeader">
      <h1 class="wtPageTitle">Workouts</h1>
      <p class="wtPageStats" v-if="store.exercises.length > 0">
        {{ totalExercises }} {{ totalExercises === 1 ? 'exercise' : 'exercises' }}
        · {{ prsThisWeek }} {{ prsThisWeek === 1 ? 'PR' : 'PRs' }} this week
      </p>
      <!-- Weekly training goal indicator -->
      <div v-if="weeklyGoalInfo" :class="['wtWeeklyGoal', { wtWeeklyGoalMet: weeklyGoalInfo.met, wtWeeklyGoalAtRisk: streakAtRisk }]">
        <!-- Flame icon (streak) -->
        <svg class="wtWeeklyGoalIcon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14 0-5.5 3-7 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.5-2.5 1.5-3.5l1 1Z"/></svg>
        <span class="wtWeeklyGoalText">
          <template v-if="weeklyGoalInfo.met">Goal hit — {{ weeklyGoalInfo.trained }}/{{ weeklyGoalInfo.target }} days</template>
          <template v-else-if="streakAtRisk">Streak at risk — {{ weeklyGoalInfo.trained }}/{{ weeklyGoalInfo.target }} days</template>
          <template v-else>{{ weeklyGoalInfo.trained }}/{{ weeklyGoalInfo.target }} days this week</template>
        </span>
        <!-- The same count as the text, drawn: one pip per day of the goal. -->
        <span class="wtWeeklyGoalPips" aria-hidden="true">
          <span
            v-for="n in weeklyGoalInfo.target"
            :key="n"
            :class="['wtWeeklyGoalPip', { wtWeeklyGoalPipDone: n <= weeklyGoalInfo.trained }]"
          ></span>
        </span>
        <span
          v-if="weekStreak >= 1"
          class="wtStreakBadge"
          :aria-label="`${weekStreak}-week training streak`"
        >{{ weekStreak }}-week streak</span>
      </div>
      <button
        v-if="setsLoggedToday > 0"
        class="wtFinishWorkoutBtn"
        @click="openWorkoutComplete"
        aria-label="Finish workout and view today's summary"
      >
        <span class="wtFinishWorkoutLabel">Finish workout</span>
        <span class="wtFinishWorkoutMeta">
          {{ setsLoggedToday }} {{ setsLoggedToday === 1 ? 'set' : 'sets' }} today
        </span>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>
      </button>
    </header>

    <!-- View toggle (Exercises / Timeline) -->
    <div v-if="store.exercises.length > 0" class="wtViewToggle">
      <button :class="['wtViewToggleBtn', { active: listView === 'exercises' }]" @click="listView = 'exercises'">Exercises</button>
      <button :class="['wtViewToggleBtn', { active: listView === 'timeline' }]" @click="listView = 'timeline'">Timeline</button>
    </div>

    <!-- Search bar (exercises view, shown when 5+ exercises, or while a query is
         still narrowing the list) -->
    <div v-if="listView === 'exercises' && (store.exercises.length >= 5 || searchQuery)" class="wtSearchBar">
      <svg class="wtSearchIcon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
      <input
        v-model="searchQuery"
        type="search"
        autocomplete="off"
        autocorrect="off"
        spellcheck="false"
        enterkeyhint="search"
        class="wtSearchInput"
        placeholder="Search exercises or tags…"
        aria-label="Search exercises or tags"
      />
      <span v-if="searchQuery" class="wtSearchCount" aria-hidden="true">{{ filteredExercises.length }} result{{ filteredExercises.length !== 1 ? 's' : '' }}</span>
      <span class="srOnly" role="status" aria-live="polite" aria-atomic="true">{{ searchResultAnnouncement }}</span>
    </div>

    <!-- Gym filter chips (#961) — exclusive select, above the additive tag row.
         Hidden until a gym exists: most lifters train in one place, and the
         first gym can be added from the exercise form, the exercise editor or
         Settings. -->
    <template v-if="listView === 'exercises' && allGyms.length > 0">
      <div class="wtTagFilterBar" role="group" aria-label="Filter by gym">
        <button
          :class="['wtTagChip', { wtTagChipActive: !effectiveGymFilter }]"
          :aria-pressed="!effectiveGymFilter"
          @click="activeGymFilter = null"
          aria-label="Show exercises from all gyms"
        >All Gyms</button>
        <button
          v-for="gym in allGyms"
          :key="gym"
          :class="['wtTagChip', { wtTagChipActive: effectiveGymFilter === gym }]"
          :aria-pressed="effectiveGymFilter === gym"
          @click="toggleGymFilter(gym)"
        >
          <span class="wtTagChipLabel">{{ gym }}</span>
        </button>
        <button
          class="wtTagChip wtTagChipManage"
          @click="gymManagerOpen = true"
          aria-label="Manage gyms"
        ><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/></svg></button>
      </div>
    </template>

    <!-- Tag filter chips with counts (exercises view only) -->
    <template v-if="listView === 'exercises' && store.allTags.length > 0">
      <div class="wtTagFilterBar" role="group" aria-label="Filter by tag">
        <button
          :class="['wtTagChip', { wtTagChipActive: activeTagFilters.length === 0 && !searchQuery }]"
          :aria-pressed="activeTagFilters.length === 0 && !searchQuery"
          @click="clearSearchAndTags"
          aria-label="Show all exercises"
        >All</button>
        <button
          v-for="tag in filteredTags"
          :key="tag"
          :class="['wtTagChip', { wtTagChipActive: activeTagFilters.includes(tag) }]"
          :aria-pressed="activeTagFilters.includes(tag)"
          @click="toggleTagFilter(tag)"
        >
          <span class="wtTagChipLabel">{{ tag }}</span>
          <span v-if="tagCounts[tag]" class="wtTagChipCount">{{ tagCounts[tag] }}</span>
        </button>
        <button
          class="wtTagChip wtTagChipManage"
          @click="openTagManager"
          aria-label="Manage tags"
        ><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg></button>
      </div>
    </template>

    <div v-if="store.exercises.length === 0 && showFreshStart" class="wtFreshStart">
      <div class="wtFreshStartIcon" aria-hidden="true">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>
      </div>
      <p class="wtFreshStartTitle">You're starting fresh!</p>
      <p class="wtFreshStartBody">Add your first exercise to begin tracking your lifts.</p>
      <button class="wtFreshStartCta" @click="openNewExerciseModal">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        Add Exercise
      </button>
    </div>
    <p v-else-if="store.exercises.length === 0" class="wtEmpty">
      No exercises yet. Tap the "+" in the top right to add your first one.
    </p>

    <template v-else-if="listView === 'exercises'">
    <p v-if="filteredExercises.length === 0 && !isFilteringActive && store.archivedExercises.length > 0" class="wtEmpty">
      All your exercises are archived. Expand "Archived" below to bring one back, or tap "+ New Exercise".
    </p>
    <p v-else-if="filteredExercises.length === 0" class="wtEmpty">
      {{ effectiveGymFilter ? 'No exercises match your filters.' : 'No exercises match your search.' }}
    </p>

    <!-- Guided session plan (#1256). Hidden while searching. -->
    <SessionPlanCard
      v-if="sessionPlan && !searchQuery"
      :plan="sessionPlan"
      :label="sessionPlanLabel"
      :top-set-load="planTopSetLoad"
      @log="logFromSessionPlan"
    />

    <!-- Explore-path one-time tip: point new users at the payoff charts
         they'd otherwise miss (the sample journey is only demonstrative if
         they open an exercise). Shown only while sample data is present. (LIFT-1086) -->
    <div v-if="showChartTip" class="wtChartTip" role="note">
      <svg class="wtChartTipIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16" aria-hidden="true"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/></svg>
      <span class="wtChartTipText">Tap any exercise to see its progress chart</span>
      <button class="wtChartTipDismiss" @click="dismissChartTip" aria-label="Dismiss tip">×</button>
    </div>

    <ul v-if="filteredExercises.length > 0" class="wtExerciseList">
      <li
        v-for="exercise in filteredExercises"
        :key="exercise.id"
        v-memo="[exercise.name, exercise.tags, rowMetaByExercise[exercise.id]?.key]"
        class="wtExerciseItem"
      >
        <div class="wtExerciseHeader">
          <button
            class="wtExerciseRow"
            @click="openDetailModal(exercise.id)"
          >
            <div class="wtExerciseNameBlock">
              <div class="wtExerciseTopLine">
                <span class="wtExerciseName">{{ exercise.name }}</span>
                <span v-if="rowMetaByExercise[exercise.id]?.isNewPRBadge" class="wtExerciseNewPR">
                  <PrIcon :size="12" />
                  <span>New PR</span>
                </span>
              </div>
              <div class="wtExerciseMetaLine">
                <span
                  v-for="tag in (exercise.tags || []).slice(0, 3)"
                  :key="tag"
                  class="wtExerciseTag"
                >{{ tag }}</span>
                <span v-if="rowMetaByExercise[exercise.id]?.lastSet" class="wtExerciseStat">
                  {{ rowMetaByExercise[exercise.id]!.lastSet!.load }}
                  × {{ rowMetaByExercise[exercise.id]!.lastSet!.reps }}
                  · {{ rowMetaByExercise[exercise.id]!.timeAgo }}
                </span>
                <span v-else class="wtExerciseStat wtExerciseStatEmpty">No sets yet</span>
              </div>
            </div>
          </button>
          <button
            class="wtExerciseLogBtn wtExerciseLogBtnCircle"
            @click="openLogForExercise(exercise.id)"
            :aria-label="`Log a set for ${exercise.name}`"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="20" height="20" aria-hidden="true">
              <line x1="12" y1="5" x2="12" y2="19"/>
              <line x1="5" y1="12" x2="19" y2="12"/>
            </svg>
          </button>
        </div>
      </li>
    </ul>

    <!-- Archived exercises disclosure -->
    <div v-if="store.archivedExercises.length > 0 && !isFilteringActive" class="wtArchivedSection">
      <button
        class="wtArchivedToggle"
        :aria-expanded="archivedOpen"
        :aria-controls="archivedListId"
        @click="archivedOpen = !archivedOpen"
      >
        <span class="wtArchivedToggleIcon" :class="{ expanded: archivedOpen }" aria-hidden="true">›</span>
        <span class="wtArchivedToggleLabel">Archived</span>
        <span class="wtArchivedToggleCount">{{ store.archivedExercises.length }}</span>
      </button>
      <ul v-if="archivedOpen" :id="archivedListId" class="wtArchivedList">
        <li
          v-for="ex in store.archivedExercises"
          :key="ex.id"
          class="wtArchivedItem"
        >
          <button
            class="wtArchivedRow"
            @click="openDetailModal(ex.id)"
            :aria-label="`View ${ex.name} (archived)`"
          >
            <span class="wtArchivedName">{{ ex.name }}</span>
            <span class="wtArchivedMeta">{{ ex.sets.length }} {{ ex.sets.length === 1 ? 'set' : 'sets' }}</span>
          </button>
          <button
            class="wtArchivedActionBtn"
            @click="unarchiveExerciseFromList(ex.id)"
            :aria-label="`Unarchive ${ex.name}`"
          >Unarchive</button>
        </li>
      </ul>
    </div>
    </template>

    <!-- Timeline view (extracted to WorkoutTimeline.vue) -->
    <WorkoutTimeline
      v-else-if="listView === 'timeline'"
      :exercises="store.exercises"
      :pr-baseline-date="prBaselineDate"
      @log-set="openTimelineLogModal"
      @edit-set="onTimelineEditSet"
      @delete-set="undoDeleteSet"
    />

  </div>

  <!-- Exercise detail modal -->
  <ExerciseDetailModal
    :exercise-id="detailExerciseId"
    @close="detailExerciseId = null"
    @open-log-set="openLogForExercise"
    @open-edit-exercise="openEditExerciseModal"
    @edit-set="openEditModal"
    @delete-set="undoDeleteSet"
  />


  <!-- Log / Edit Set Modal -->
  <Teleport to="body"><Transition name="overlay">
    <div v-if="showModal" class="repMaxOverlay logSetOverlay" @click.self="onOverlayClick" @keydown.escape="closeModal">
      <div ref="logSheetEl" class="repMaxModal logSetSheet" :class="{ logSetSheetForm: !timerCtrl.timerActive.value }" :style="logSwipe.dragStyle()" @click.self="timerCtrl.editingPresets.value = false" role="dialog" aria-modal="true" aria-labelledby="log-modal-title">
        <div ref="logSheetHandleEl" class="logSetSheetHandle" aria-hidden="true"></div>

        <!-- Rest timer view -->
        <template v-if="timerCtrl.timerActive.value">
          <RestTimerContent
            :exercise-name="selectedExerciseName"
            :ctrl="timerCtrl"
            @skip-to-next="skipToNextSet"
            @dismiss="dismissTimer"
            @close="closeModal"
            @restore="showModal = true"
          />
        </template>

        <!-- Log / edit form -->
        <template v-else>
          <div class="wtModalHeader">
            <button v-if="isLogForExercise" class="wtLogHistoryBtn" @click="openHistoryFromLog" aria-label="View set history">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><path d="M3 3v5h5"/><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8"/><path d="M12 7v5l4 2"/></svg>
            </button>
            <h2 id="log-modal-title">{{ modalTitle }}</h2>
            <button v-if="isLogForExercise" class="wtPlateSettingsBtn" @click="openEditExerciseModal(store.exercises.find(e => e.id === selectedExerciseId)!)" aria-label="Exercise settings">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
            </button>
          </div>

          <!-- Screen-reader confirmation of the last saved/edited set (#1148).
               The modal stays open with cleared fields after a save, so this
               polite live region is the only save feedback a blind user gets. -->
          <span class="srOnly" role="status" aria-live="polite" aria-atomic="true">{{ setLogAnnouncement }}</span>

          <!-- New exercise mode: name + tags input -->
          <template v-if="!isEditMode && selectedExerciseId === '__new__'">
            <!--
              Exercise-name autocomplete as an ARIA combobox + listbox (LIFT-1304).
              The listbox is a SIBLING of the <label>, not a child: an implicit
              label contributes its ENTIRE subtree to the accessible name, so a
              nested list made the field announce as "Exercise name Bench Press
              Chest · Push Incline Bench Press …". The wrapper carries the
              label's bottom margin so the layout is unchanged.
            -->
            <div class="wtNewExerciseNameField">
              <label class="repMaxLabel">
                Exercise name
                <div class="repMaxInputRow">
                  <input
                    v-model.trim="newExerciseName"
                    type="text"
                    placeholder="e.g. Bench Press"
                    class="repMaxInput"
                    maxlength="50"
                    autocomplete="off"
                    autocapitalize="words"
                    autocorrect="off"
                    spellcheck="false"
                    enterkeyhint="done"
                    role="combobox"
                    aria-autocomplete="list"
                    :aria-expanded="suggestionsOpen"
                    :aria-controls="suggestionsOpen ? EXERCISE_SUGGESTIONS_ID : undefined"
                    :aria-activedescendant="activeSuggestionId"
                    @keydown="onExerciseNameKeydown"
                  />
                </div>
              </label>
              <ul v-if="suggestionsOpen" :id="EXERCISE_SUGGESTIONS_ID" class="wtExerciseSuggestions" role="listbox" aria-label="Exercise suggestions">
                <li
                  v-for="(entry, i) in exerciseSuggestions"
                  :id="suggestionOptionId(i)"
                  :key="entry.name"
                  :class="['wtExerciseSuggestionItem', { wtExerciseSuggestionItemActive: i === activeSuggestionIndex }]"
                  role="option"
                  :aria-selected="i === activeSuggestionIndex"
                  tabindex="-1"
                  @mousedown.prevent="selectExerciseSuggestion(entry)"
                  @touchstart.prevent="selectExerciseSuggestion(entry)"
                >
                  <span class="wtSuggestionName">{{ entry.name }}</span>
                  <span class="wtSuggestionTags">{{ entry.tags.join(' · ') }}</span>
                </li>
              </ul>
            </div>
            <div class="repMaxLabel">
              Tags
              <div class="wtTagPicker">
                <button
                  v-for="tag in allNewExerciseTags"
                  :key="tag"
                  :class="['wtTagPickerChip', { wtTagPickerChipActive: newExerciseTags.includes(tag) }]"
                  :style="!newExerciseTags.includes(tag)
                    ? { borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }
                    : {}"
                  @click="toggleNewExerciseTag(tag)"
                >{{ tag }}</button>
                <span v-if="newTagAdding" class="wtTagInlineAdd">
                  <input
                    v-model.trim="newExerciseTagInput"
                    type="text"
                    autocomplete="off"
                    autocapitalize="words"
                    autocorrect="off"
                    spellcheck="false"
                    placeholder="Tag name"
                    maxlength="30"
                    class="wtTagInlineInput"
                    ref="newTagInputEl"
                    aria-label="New tag name"
                    @keyup.enter="addNewExerciseTag"
                    @blur="finishNewTagAdd"
                  />
                </span>
                <button v-else class="wtTagPickerChip wtTagAddChip" @mousedown.prevent @click="startNewTagAdd" aria-label="Add tag">+</button>
              </div>
            </div>
            <!--
              Gym membership at creation time (#984). Mirrors EditExerciseModal's
              Gym section so there is one interaction path, not two — but here it
              seeds `gyms` through addExercise itself rather than round-tripping
              through setExerciseGyms. Always rendered: with no gyms configured
              the inline "+" is a first-gym creation path, same as #963.
            -->
            <div class="repMaxLabel">
              Gym
              <div class="wtTagPicker" role="group" aria-label="Gym membership">
                <button
                  v-for="gym in allGyms"
                  :key="gym"
                  :aria-pressed="newExerciseGyms.includes(gym)"
                  :class="['wtTagPickerChip', { wtTagPickerChipActive: newExerciseGyms.includes(gym) }]"
                  :style="!newExerciseGyms.includes(gym)
                    ? { borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }
                    : {}"
                  @click="toggleNewExerciseGym(gym)"
                >{{ gym }}</button>
                <span v-if="newGymAdding" class="wtTagInlineAdd">
                  <input
                    v-model.trim="newExerciseGymInput"
                    type="text"
                    autocomplete="off"
                    autocapitalize="words"
                    autocorrect="off"
                    spellcheck="false"
                    placeholder="Gym name"
                    :maxlength="GYM_NAME_MAX_LENGTH"
                    class="wtTagInlineInput"
                    ref="newGymInputEl"
                    aria-label="New gym name"
                    @keyup.enter="addNewExerciseGym"
                    @blur="finishNewGymAdd"
                  />
                </span>
                <button v-else-if="allGyms.length < MAX_GYMS" class="wtTagPickerChip wtTagAddChip" @mousedown.prevent @click="startNewGymAdd" aria-label="Add gym">+</button>
              </div>
              <span class="iosSettingsFooter">Leave empty to show this exercise at every gym.</span>
            </div>
            <!-- Plate calculator settings for new exercise -->
            <div class="iosSettingsSection">
              <span class="iosSettingsHeader">Input Mode</span>
              <div class="iosSettingsGroup">
                <!-- Named by the visible row label, not a duplicated
                     `aria-label` string — see EditExerciseModal (LIFT-1308). -->
                <div class="iosSettingsRow">
                  <span id="wt-new-exercise-plate-mode-label" class="iosSettingsRowLabel">Plate calculator</span>
                  <button
                    class="iosToggle"
                    :class="{ iosToggleOn: newExercisePlateMode }"
                    role="switch"
                    :aria-checked="newExercisePlateMode"
                    aria-labelledby="wt-new-exercise-plate-mode-label"
                    @click="newExercisePlateMode = !newExercisePlateMode"
                  >
                    <span class="iosToggleKnob"></span>
                  </button>
                </div>
                <template v-if="newExercisePlateMode">
                  <div class="iosSettingsRow">
                    <span class="iosSettingsRowLabel">Counting</span>
                    <div class="iosSegmentedControl">
                      <button
                        :class="['iosSegment', { iosSegmentActive: newExercisePlateCountMode === 'per-side' }]"
                        @click="newExercisePlateCountMode = 'per-side'"
                      >Per side</button>
                      <button
                        :class="['iosSegment', { iosSegmentActive: newExercisePlateCountMode === 'total' }]"
                        @click="newExercisePlateCountMode = 'total'"
                      >Total</button>
                    </div>
                  </div>
                  <div class="iosSettingsRow">
                    <span class="iosSettingsRowLabel">Starting weight</span>
                    <div class="iosStepper">
                      <button class="iosStepperBtn" @click="newExerciseBarWeight = Math.max(0, newExerciseBarWeight - 5)" aria-label="Decrease weight">−</button>
                      <input
                        v-if="newBarWeightEditing"
                        ref="newBarWeightInputEl"
                        :value="newExerciseBarWeight"
                        type="text"
                        inputmode="numeric"
                        autocomplete="off"
                        class="iosStepperInput"
                        aria-label="Starting weight"
                        @focus="($event.target as HTMLInputElement)?.select()"
                        @blur="newExerciseBarWeight = Math.max(0, Math.min(MAX_WEIGHT, Math.round(Number(($event.target as HTMLInputElement).value) || 0))); newBarWeightEditing = false"
                      />
                      <button v-else class="iosStepperValue iosStepperValueTappable" @click="newBarWeightEditing = true; nextTick(() => newBarWeightInputEl?.focus())">{{ newExerciseBarWeight }} {{ weightUnit }}</button>
                      <button class="iosStepperBtn" @click="newExerciseBarWeight = Math.min(MAX_WEIGHT, newExerciseBarWeight + 5)" aria-label="Increase weight">+</button>
                    </div>
                  </div>
                </template>
              </div>
            </div>
          </template>

          <!-- Date as subtitle (tappable) -->
          <p v-else-if="isLogForExercise || isEditMode" class="wtModalSubtitle">
            <span class="wtDateBtnWrap">
              <span class="wtDateMetaLabel" aria-hidden="true">{{ dateDisplay }}</span>
              <input
                v-model="date"
                type="date"
                autocomplete="off"
                :max="today"
                ref="dateInputEl"
                tabindex="-1"
                class="wtDateOverlayInput"
                :aria-label="'Log date, currently ' + dateDisplay"
                @click="tryShowDatePicker"
                @change="touchRememberedDate"
              />
            </span>
          </p>

          <!--
            Consolidated "Suggestions" drawer (#759 / #770) — one interaction
            path, not three. Folds the usual-ladder / last-session quick-fill and
            the PR-anchored Intensity table into a single segmented disclosure.
            The routine ladder (or last-session) lens is the default and stays
            expanded so the one-tap ghost-arm logging flow is preserved; the
            Intensity slider is a tap away on the segmented control. The Intensity
            lens ceils to a loadable plate increment, so its 100% end reaches
            PR-beating loads — the former separate PR table is just this table
            read at 100% (#770). Each lens reuses its existing chip/row markup.
          -->
          <div
            v-if="!isEditMode && isLogForExercise && suggestionLenses.length"
            :class="['wtPrTargets', 'wtSuggestions', { wtPrTargetsExpanded: suggestionsExpanded }]"
          >
            <button class="wtPrTargetsHeader" @click="suggestionsExpanded = !suggestionsExpanded" :aria-expanded="suggestionsExpanded">
              <span class="wtPrTargetsTitleCol">
                <span class="wtPrTargetsTitle">Suggestions</span>
                <span class="wtPrTargetsSub">{{ suggestionHeaderSub }}</span>
              </span>
              <svg :class="['wtPrTargetsChevron', { wtPrTargetsChevronOpen: suggestionsExpanded }]" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
            </button>

            <div v-if="suggestionsExpanded" class="wtSuggestionBody">
              <div v-if="suggestionLenses.length > 1" class="wtSuggestionSegments" role="tablist" aria-label="Suggestion type">
                <button
                  v-for="lens in suggestionLenses"
                  :key="lens"
                  type="button"
                  role="tab"
                  :aria-selected="currentLens === lens"
                  :class="['wtSuggestionSegment', { wtSuggestionSegmentActive: currentLens === lens }]"
                  @click="activeLens = lens"
                >{{ lensLabel(lens) }}</button>
              </div>

              <!-- Routine: usual-ladder rungs (quick-fill + ghost-arm) -->
              <template v-if="currentLens === 'routine' && usualLadder">
                <span class="wtPrevSessionLabel">{{ ladderLabel }}</span>
                <div ref="ladderChipsEl" class="wtPrevSessionChips">
                  <button
                    v-for="(rung, i) in usualLadder.rungs"
                    :key="i"
                    class="wtPrevSessionChip"
                    :class="{
                      wtPrevSessionChipUsed: rungStates[i] === 'done',
                      wtPrevSessionChipNext: rungStates[i] === 'next',
                      wtPrevSessionChipSkipped: rungStates[i] === 'skipped',
                    }"
                    :aria-current="rungStates[i] === 'next' ? 'step' : undefined"
                    :aria-label="rungStates[i] === 'done' ? `${setLoadText(rung)}, logged`
                      : rungStates[i] === 'skipped' ? `${setLoadText(rung)}, skipped` : undefined"
                    @click="fillSet(rung)"
                  >{{ setLoadText(rung) }}</button>
                </div>
              </template>

              <!-- Last session, set by set. The default when no routine is detected. -->
              <template v-else-if="currentLens === 'last' && lastSession">
                <span class="wtPrevSessionLabel">Last session · {{ formatShortDate(lastSession.date + 'T12:00:00') }}</span>
                <div ref="lastSessionChipsEl" class="wtPrevSessionChips">
                  <button
                    v-for="(s, i) in lastSessionPlan"
                    :key="i"
                    class="wtPrevSessionChip"
                    :class="{
                      wtPrevSessionChipUsed: lastSessionStates[i] === 'done',
                      wtPrevSessionChipNext: lastSessionStates[i] === 'next',
                      wtPrevSessionChipSkipped: lastSessionStates[i] === 'skipped',
                    }"
                    :aria-current="lastSessionStates[i] === 'next' ? 'step' : undefined"
                    :aria-label="lastSessionStates[i] === 'done' ? `${setLoadText(s)}, logged`
                      : lastSessionStates[i] === 'skipped' ? `${setLoadText(s)}, skipped` : undefined"
                    @click="fillSet(s)"
                  >{{ setLoadText(s) }}</button>
                </div>
              </template>

              <!-- Intensity: PR-anchored weight × reps at the chosen % of max.
                   Ceiling rounding means the 100% end reaches PR-beating loads,
                   so this one lens spans warmups → PR (#770). -->
              <template v-else-if="currentLens === 'intensity'">
                <span class="wtPrevSessionLabel">{{ intensityPct }}% of {{ displayWeight(intensityOneRM!) }} {{ weightUnit }} {{ baselineMaxLabel }}</span>
                <!-- Tappable presets (configured in Settings, #776) — the fast path;
                     the slider below stays for one-off intensities. -->
                <div v-if="intensityPresets.length" class="wtPrevSessionChips wtIntensityPresetChips" role="group" aria-label="Intensity presets">
                  <button
                    v-for="p in intensityPresets"
                    :key="p"
                    type="button"
                    class="wtPrevSessionChip"
                    :class="{ wtPrevSessionChipNext: intensityPct === p }"
                    :aria-pressed="intensityPct === p"
                    @click="intensityPct = p"
                  >{{ p }}%</button>
                </div>
                <div class="wtIntensityControl">
                  <input
                    type="range"
                    min="0"
                    max="100"
                    :step="INTENSITY_STEP"
                    v-model.number="intensityPct"
                    class="wtIntensitySlider"
                    :aria-label="`Intensity, ${intensityPct} percent of max`"
                  />
                  <span class="wtIntensityValue">{{ intensityPct }}%</span>
                </div>
                <div v-if="intensityTable.length" class="wtPrTargetsList wtSuggestionList">
                  <button
                    v-for="(row, i) in intensityTable"
                    :key="row.reps"
                    :class="['wtPrTargetsRow', { wtPrTargetsRowActive: intensityUsed[i] }]"
                    :aria-label="`${addedLoadLabel(row.weight)} for ${row.reps} rep${row.reps === 1 ? '' : 's'}, ${row.e1rm} ${weightUnit} estimated 1RM`"
                    @click="fillFromIntensity(row, i)"
                  >
                    <span class="wtPrTargetsReps">{{ row.reps }}</span>
                    <span class="wtPrTargetsRepsLabel">{{ row.reps === 1 ? 'rep' : 'reps' }}</span>
                    <!-- Rows are already in the display unit (LIFT-1315) — running
                         them through displayWeight() again would convert twice.
                         On a bodyweight-loaded lift a row is the ADDED weight
                         beside an e1RM of the whole load, so it is worded like
                         the chips above it ("+25 lbs"), not as the load
                         (LIFT-1566). -->
                    <span class="wtPrTargetsWeight">{{ addedLoadLabel(row.weight) }}</span>
                    <span class="wtPrTargetsE1rm">~{{ row.e1rm }} {{ weightUnit }} e1RM</span>
                  </button>
                </div>
                <p v-else class="wtIntensityEmpty">Nothing loadable at {{ intensityPct }}% — slide higher.</p>
              </template>
            </div>
          </div>

          <!-- Weight + Reps (primary inputs — keep at top for keyboard visibility) -->
          <div v-if="selectedExerciseId === '__new__'" class="wtSectionDivider">
            <span class="wtSectionDividerLine"></span>
            <span class="wtSectionDividerText">Log a set (optional)</span>
            <span class="wtSectionDividerLine"></span>
          </div>
          <!-- Live 1RM estimate / PR target -->
          <div v-if="liveEstimate" class="repMaxResult">
            <span class="repMaxResultLabel">Estimated 1RM{{ establishedBest ? ` (${baselineBestLabel}: ${displayWeight(establishedBest)} ${weightUnit})` : '' }}</span>
            <span class="repMaxResultValue">{{ liveEstimate }} {{ weightUnit }}</span>
            <span v-if="isNewPR" class="wtPrBadge">{{ prBadgeLabel }}</span>
          </div>
          <!-- The to-beat cards are controls, so they carry the app's settled
               custom-button shape — role + tabindex + BOTH activation keys
               (LIFT-1305). Accessible name comes from the contents, which the
               button role permits, so it can never drift from what is on screen.
               This card is only a control in plate mode, so role/tabindex are
               bound to the same flag that makes it look tappable. -->
          <div
            v-else-if="prTargetWeight"
            class="repMaxResult repMaxResultTarget"
            :class="{ repMaxResultTappable: plateMode }"
            :role="plateMode ? 'button' : undefined"
            :tabindex="plateMode ? 0 : undefined"
            @click="plateMode && loadPRTarget()"
            @keydown.enter="plateMode && loadPRTarget()"
            @keydown.space.prevent="plateMode && loadPRTarget()"
          >
            <span class="repMaxResultLabel">{{ prTargetLabel }}</span>
            <!-- Every weight this card and the two reps cards below print is an
                 ADDED weight on a bodyweight-loaded lift — the target, the typed
                 value, the best each is measured against — so each is worded
                 like the chips ("+30 lbs", "Bodyweight"), never set beside a
                 bare unit (LIFT-1566). `!== null`, not truthiness: an added-0
                 best is real, and it is the one the word exists to name. -->
            <span class="repMaxResultValue">{{ addedLoadLabel(prTargetWeight) }} × {{ reps }}</span>
            <span v-if="bestWeightAtReps !== null" class="repMaxPersonalBest">Your best at {{ reps }} rep{{ reps === 1 ? '' : 's' }}: {{ addedLoadLabel(displayWeight(bestWeightAtReps)) }}</span>
            <span v-if="plateMode" class="repMaxPersonalBest">Tap to load plates</span>
          </div>
          <!-- Bodyweight-loaded and the lifter's own bodyweight at this rep count
               already beats their best — no added weight to suggest (#1328).
               Tappable like every other to-beat card since LIFT-1330: "add
               nothing" is now a value the field can hold, so the card loads its
               own answer (0) instead of leaving the one target in the sheet that
               the lifter has to translate by hand. -->
          <div
            v-else-if="bodyweightBeatsPRTarget"
            class="repMaxResult repMaxResultTarget repMaxResultTappable"
            role="button"
            tabindex="0"
            @click="loadBodyweightOnlyTarget"
            @keydown.enter="loadBodyweightOnlyTarget"
            @keydown.space.prevent="loadBodyweightOnlyTarget"
          >
            <span class="repMaxResultLabel">{{ prTargetLabel }}</span>
            <span class="repMaxResultValue">Bodyweight × {{ reps }} <PrIcon :size="20" /></span>
            <span class="repMaxPersonalBest">Bodyweight alone at {{ reps }} rep{{ reps === 1 ? '' : 's' }} beats {{ isRecentBaseline ? 'your recent best' : 'your best' }} — no added weight needed</span>
            <span class="repMaxPersonalBest">Tap to set added weight</span>
          </div>
          <div
            v-else-if="prTargetReps === 0"
            class="repMaxResult repMaxResultTarget repMaxResultTappable"
            role="button"
            tabindex="0"
            @click="loadSinglePRTargetRep"
            @keydown.enter="loadSinglePRTargetRep"
            @keydown.space.prevent="loadSinglePRTargetRep"
          >
            <span class="repMaxResultLabel">{{ prTargetLabel }}</span>
            <span class="repMaxResultValue">{{ typedLoadLabel }} × 1 <PrIcon :size="20" /></span>
            <span class="repMaxPersonalBest">Any rep at this weight is a {{ isRecentBaseline ? 'new recent best' : 'new PR' }}</span>
            <span class="repMaxPersonalBest">Tap to set reps</span>
          </div>
          <div
            v-else-if="prTargetReps"
            class="repMaxResult repMaxResultTarget repMaxResultTappable"
            role="button"
            tabindex="0"
            @click="loadPRTargetReps"
            @keydown.enter="loadPRTargetReps"
            @keydown.space.prevent="loadPRTargetReps"
          >
            <span class="repMaxResultLabel">{{ prTargetLabel }}</span>
            <span class="repMaxResultValue">{{ typedLoadLabel }} × {{ prTargetReps }}</span>
            <span v-if="bestRepsAtWeight" class="repMaxPersonalBest">Your best at {{ typedLoadLabel }}: {{ bestRepsAtWeight }} rep{{ bestRepsAtWeight === 1 ? '' : 's' }}</span>
            <span v-else class="repMaxPersonalBest">New weight — first attempt at {{ typedLoadLabel }}</span>
            <span class="repMaxPersonalBest">Tap to set reps</span>
          </div>
          <div
            v-else-if="overloadNudge"
            class="repMaxResult repMaxResultTarget repMaxResultTappable wtOverloadCard"
            role="button"
            tabindex="0"
            :aria-label="`Load suggested set, ${addedLoadLabel(overloadNudge.displayWeight)} × ${overloadNudge.reps}`"
            @click="acceptOverloadNudge"
            @keydown.enter="acceptOverloadNudge"
            @keydown.space.prevent="acceptOverloadNudge"
          >
            <span class="repMaxResultLabel">Suggestion</span>
            <span class="repMaxResultValue">{{ addedLoadLabel(overloadNudge.displayWeight) }} × {{ overloadNudge.reps }}</span>
            <span class="repMaxPersonalBest">Up from {{ addedLoadLabel(displayWeight(overloadNudge.fromWeightLbs)) }} × {{ overloadNudge.fromReps }} · Tap to load</span>
          </div>
          <div v-else-if="!isEditMode && isLogForExercise" class="repMaxResult repMaxResultPlaceholder">
            <span class="repMaxResultLabel">Estimated 1RM</span>
            <span class="repMaxResultPlaceholderText">Enter weight and reps to see estimate</span>
          </div>

          <!--
            Primary WEIGHT + REPS cards per screens/05-logset-platecalc.png.
            Layout: two cards side-by-side, weight (~60%) on the left with a
            big 44px number and the unit suffix, reps (~40%) on the right
            with the value stacked above a [−][+] stepper.

            Shown in BOTH numpad and plate modes — in plate mode the WEIGHT
            input displays the live-computed total from the plates picker
            below, and typing into it switches to manual override (the
            existing `syncPlatesFromWeight` watcher reverse-syncs plates).
            The standalone reps stepper that used to render in plate mode
            is gone — the REPS card here covers the same job and avoids
            the parallel input that gemini-3.1-pro flagged as a P1
            (the v-else previously hid this row entirely in plate mode,
            which after step 5c removed the in-card weight display would
            leave the user with no visible weight at all).
          -->
          <div class="wtInputRow logSetFieldsRow">
            <!-- On a bodyweight-loaded exercise the field means ADDED weight, so
                 it says so (LIFT-1330) — "Weight: 135" on a pull-up reads as if
                 the lifter has to load something, which is how a plain
                 bodyweight set came to look unloggable. The accessible name
                 tracks the visible label rather than staying pinned to "Weight"
                 (WCAG 2.5.3), and the placeholder drops the barbell-sized 135. -->
            <label :class="['repMaxLabel', 'logSetField', 'logSetFieldWeight', { logSetFieldActive: weightHasValue }]">
              <span class="logSetFieldLabel">{{ weightFieldLabel }} <span class="logSetFieldLabelUnit">({{ weightUnit }})</span></span>
              <div class="logSetFieldValueRow">
                <input
                  ref="weightInputEl"
                  v-model="weightStr"
                  type="text"
                  inputmode="decimal"
                  enterkeyhint="next"
                  autocomplete="off"
                  :placeholder="weightFieldPlaceholder"
                  class="repMaxInput logSetFieldInput"
                  :aria-label="weightFieldAriaLabel"
                  @focus="onWeightFocus"
                  @click="onWeightClick"
                  @input.capture="onWeightInput"
                  @keydown.enter.prevent="repsInputEl?.focus()"
                />
                <button
                  v-if="weightHasValue"
                  type="button"
                  class="logSetFieldClear"
                  aria-label="Clear weight"
                  @mousedown.prevent
                  @click.prevent="clearWeight"
                >×</button>
              </div>
            </label>

            <div :class="['repMaxLabel', 'logSetField', 'logSetFieldReps', { logSetFieldActive: reps !== null && reps > 0 }]">
              <span class="logSetFieldLabel">Reps</span>
              <input
                ref="repsInputEl"
                v-model="repsStr"
                type="text"
                inputmode="numeric"
                enterkeyhint="done"
                autocomplete="off"
                :placeholder="ghostArmed && nextSet ? String(nextSet.reps) : '—'"
                class="repMaxInput logSetFieldInput logSetFieldInputReps"
                aria-label="Reps"
                @input.capture="onRepsInput"
              />
              <div class="logSetFieldStepRow">
                <button
                  type="button"
                  class="logSetStepBtn"
                  :disabled="!ghostArmed && (reps === null || reps <= 0)"
                  aria-label="Decrease reps"
                  @mousedown.prevent
                  @click="adjustReps(-1)"
                >−</button>
                <button
                  type="button"
                  class="logSetStepBtn logSetStepBtnPrimary"
                  :disabled="reps !== null && reps >= MAX_REPS"
                  aria-label="Increase reps"
                  @mousedown.prevent
                  @click="adjustReps(1)"
                >+</button>
              </div>
            </div>
          </div>

          <!--
            Effort annotation (#1271). The toggle records that the lifter attempted the rep AFTER
            the logged count and missed it, which is a strictly higher-output
            set than the same reps re-racked. One optional tap, off by default
            — this fires on every set, so a blocking prompt would cost more
            than the ambiguity it removes. aria-pressed rather than a
            checkbox: it is a two-state toggle button, and the label already
            carries the target rep.
          -->
          <div class="wtEffortRow">
            <button
              type="button"
              :class="['wtEffortToggle', { wtEffortToggleActive: attemptedNextRep }]"
              :aria-pressed="attemptedNextRep"
              @click="attemptedNextRep = !attemptedNextRep"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>
              <span class="wtEffortToggleLabel">{{ nextRepToggleLabel }}</span>
            </button>
            <!-- The set just logged, when Save is offering a different one. Last
                 in the row, so it comes and goes without moving anything. -->
            <button
              v-if="repeatableSet"
              type="button"
              class="wtRepeatSetBtn"
              @mousedown.prevent
              @click="fillSet(repeatableSet)"
            >Repeat {{ setLoadText(repeatableSet) }}</button>
          </div>

          <!-- One-time hint: plate calculator discoverability (LIFT-388) -->
          <div
            v-if="showPlateHint"
            class="wtPlateHint"
            role="button"
            tabindex="0"
            @click="openSettingsFromHint"
            @keydown.enter="openSettingsFromHint"
            @keydown.space.prevent="openSettingsFromHint"
          >
            <svg class="wtPlateHintIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
            <span class="wtPlateHintText">Tip: Enable the plate calculator in exercise settings</span>
            <button class="wtPlateHintDismiss" @click.stop="dismissPlateHint" aria-label="Dismiss hint">×</button>
          </div>

          <!--
            Plate calculator (shown when exercise is in plates mode).
            Matches screens/05-logset-platecalc.png:
            - Bordered card with header row: "PER SIDE · 45 LB BAR" + delta vs last
            - 5-column grid: gold +N pill on top, count, dim −N pill on bottom
            The weight value itself is rendered by the WEIGHT card above; this
            card is purely the plate-picker chrome.
          -->
          <div v-if="plateMode && !isEditMode" class="wtPlateCalc wtPlateCard">
            <div class="wtPlateCardHeader">
              <span class="wtPlateCardHeaderLabel">{{ isPerSide ? `PER SIDE · ${currentBarWeight} ${weightUnit} BAR` : `TOTAL · ${currentBarWeight} ${weightUnit} BAR` }}</span>
            </div>
            <div class="wtPlateGrid">
              <div v-for="denom in activeDenominations" :key="denom" class="wtPlateCol">
                <button class="wtPlateBtn wtPlateBtnAdd" @click="addPlate(denom)" :aria-label="`Add ${denom} ${weightUnit}`">+{{ denom }}</button>
                <div class="wtPlateCountBox" :class="{ wtPlateCountActive: plateCounts.get(denom) }">
                  <span class="wtPlateCountNum">{{ plateCounts.get(denom) || 0 }}</span>
                </div>
                <button class="wtPlateBtn wtPlateBtnRemove" :class="{ wtPlateBtnRemoveDim: !currentPlates.includes(denom) }" @click="removePlate(denom)" :disabled="!currentPlates.includes(denom)" :aria-label="`Remove ${denom} ${weightUnit}`">−{{ denom }}</button>
              </div>
            </div>
          </div>

          <!-- Actions (always last) -->
          <div class="repMaxActions">
            <button class="repMaxBtn repMaxBtnCalc" :disabled="!canSave" @mousedown.prevent @click="saveSet">
              {{ isEditMode ? 'Save Changes' : (selectedExerciseId === '__new__' && !hasSetData ? 'Add Exercise' : (ghostArmed ? ghostSaveLabel : 'Save')) }}
              <span v-if="saveTick > 0" :key="saveTick" class="saveTick" aria-hidden="true" @animationend.self="saveTick = 0">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/></svg>
              </span>
            </button>
            <button class="repMaxBtn repMaxBtnClose" @click="closeModal">{{ isEditMode ? 'Cancel' : 'Done' }}</button>
          </div>

        </template>
      </div>
    </div>
  </Transition></Teleport>


  <!-- Edit Exercise Modal (extracted to EditExerciseModal.vue) -->
  <EditExerciseModal
    :exercise="editTargetExercise"
    :all-tags="store.allTags"
    :all-gyms="allGyms"
    @create-gym="gymActions.createGym"
    @close="editTarget = null"
    @save="onEditExerciseSave"
    @archive="handleArchiveFromEdit"
    @unarchive="handleUnarchiveFromEdit"
    @delete="onEditExerciseDelete"
  />

  <!-- Exercise Picker (timeline + Log Set; extracted to ExercisePickerModal.vue) -->
  <ExercisePickerModal
    :open="timelineLogPicking"
    :exercises="exercisesByRecency"
    @close="timelineLogPicking = false"
    @select="pickExerciseForLog"
    @create-new="pickNewExerciseFromPicker"
  />

  <!-- Tag Manager Modal (extracted to TagManagerModal.vue) -->
  <TagManagerModal
    :open="tagManagerOpen"
    :all-tags="store.allTags"
    :exercises="store.exercises"
    @close="tagManagerOpen = false"
    @create-tag="store.addCustomTag"
    @rename-tag="onRenameTag"
    @delete-tag="confirmDeleteTag"
    @toggle-exercise-tag="store.toggleExerciseTag"
  />

  <!-- Gym Manager Modal (#961) — create/rename/delete gyms + bulk membership -->
  <GymManagerModal
    :open="gymManagerOpen"
    :gyms="allGyms"
    :exercises="store.exercises"
    @close="gymManagerOpen = false"
    @create-gym="gymActions.createGym"
    @rename-gym="onRenameGym"
    @delete-gym="gymActions.deleteGym"
    @toggle-exercise-gym="gymActions.toggleExerciseGym"
  />

  <!-- Rest timer bar -->
  <button
    v-if="restTimerEnabled && !showModal"
    class="wtRestBar"
    :class="{ wtRestBarActive: timerCtrl.timerActive.value && !showModal, wtRestBarUrgent: timerCtrl.timerUrgent.value && timerCtrl.timerActive.value && !showModal }"
    @click="openRestTimer"
  >
    <template v-if="timerCtrl.timerActive.value">
      <div class="wtRestBarProgress" :style="{ transform: `scaleX(${timerCtrl.timerProgress.value})` }"></div>
      <svg class="wtRestBarIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
      <span class="wtRestBarTime">{{ timerCtrl.timerDisplay.value }}</span>
      <span class="wtRestBarLabel">remaining</span>
    </template>
    <template v-else>
      <svg class="wtRestBarIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
      <span class="wtRestBarLabel">Start Rest Timer</span>
    </template>
  </button>

  <Teleport to="body">
    <Transition name="overlay">
      <WorkoutCompleteView
        v-if="workoutCompleteSummary"
        :summary="workoutCompleteSummary"
        @close="workoutCompleteDate = null"
      />
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted, defineAsyncComponent } from 'vue'
import { currentExerciseId, useWorkoutStore } from '../stores/workout'
import { buildSessionSummary } from '../lib/sessionSummary'
import { buildSessionPlan, type SessionPlanItem } from '../lib/sessionPlan'
import { todayISO, setDayKey, formatShortDate, formatHistoryDate, daysBetweenISO } from '../lib/dates'
import { useToday } from '../lib/today'

const WorkoutCompleteView = defineAsyncComponent(() => import('../components/WorkoutCompleteView.vue'))
import type { Exercise, WorkoutSet } from '../stores/workout'

import { useAnalytics } from '../composables/useAnalytics'
import { useWeightUnit } from '../composables/useWeightUnit'
import { useRestTimer } from '../composables/useRestTimer'
import { useRestTimerController } from '../composables/useRestTimerController'
import { useUndoToast } from '../composables/useUndoToast'
import { useSwipeToDismiss } from '../composables/useSwipeToDismiss'
import { useModal } from '../composables/useModal'
import { useHaptics } from '../composables/useHaptics'
import { useSound } from '../composables/useSound'
import { useSaveFeedback } from '../composables/useSaveFeedback'
import { usePRBaseline } from '../composables/usePRBaseline'
import { useSetLogCeremony } from '../composables/useSetLogCeremony'
import { useProgressionStore } from '../stores/progression'
import { generateIntensityTable, DEFAULT_INTENSITY_MAX_REPS, type IntensityRow } from '../lib/intensityTable'
import {
  formatSetLoad,
  isBodyweightOnlyLoad,
} from '../lib/bodyweightLoad'
import { computeWeeklyGoal } from '../lib/weeklyGoal'
import ExerciseDetailModal from './ExerciseDetailModal.vue'
import RestTimerContent from '../components/RestTimerContent.vue'
import PrIcon from '../components/PrIcon.vue'
import WorkoutTimeline from '../components/WorkoutTimeline.vue'
import EditExerciseModal, { type EditExerciseSave } from '../components/EditExerciseModal.vue'
import TagManagerModal from '../components/TagManagerModal.vue'
import GymManagerModal from '../components/GymManagerModal.vue'
import ExercisePickerModal from '../components/ExercisePickerModal.vue'
import SessionPlanCard from '../components/SessionPlanCard.vue'
import { useGymActions } from '../composables/useGymActions'
import { isTextEntry, isTouchPrimary } from '../lib/textEntry'
import { ladderChipScrollLeft } from '../lib/ladderScroll'
import type { PlannedSet } from '../lib/nextSet'
import { MAX_WEIGHT, MAX_REPS } from '../lib/inputLimits'
import { MAX_GYMS, GYM_NAME_MAX_LENGTH } from '../lib/gyms'
import { useExerciseFilters } from '../composables/useExerciseFilters'
import { useSetDraft } from '../composables/useSetDraft'
import { usePlateStack } from '../composables/usePlateStack'
import { useAddedLoad } from '../composables/useAddedLoad'
import { useNextSet } from '../composables/useNextSet'
import { useUsualLadder } from '../composables/useUsualLadder'
import { useSetTargets } from '../composables/useSetTargets'
import { useNewExerciseForm } from '../composables/useNewExerciseForm'

const store = useWorkoutStore()
const today = useToday()
const progressionStore = useProgressionStore()
const { logEvent } = useAnalytics()
const { show: showUndo } = useUndoToast()
const { restTimerEnabled } = useRestTimer()
const { weightUnit, displayWeight, toLbs } = useWeightUnit()
const { impactLight } = useHaptics()
const { playSound } = useSound()
const { confirmSave } = useSaveFeedback()
const { prBaselineDate, strengthBaselineMode } = usePRBaseline()

// Labels that name the baseline in force (#1272). Every "best" the log sheet
// shows — the intensity anchor, the live estimate, the to-beat card — is
// `getExercisePR(id, prBaselineDate)`, which in recent mode is a rolling window
// rather than the all-time peak. Calling a recent best a "PR" would misreport
// it, so the copy follows the mode.
const isRecentBaseline = computed(() => strengthBaselineMode.value === 'recent')
const baselineMaxLabel = computed(() => (isRecentBaseline.value ? 'recent max' : 'max'))
const baselineBestLabel = computed(() => (isRecentBaseline.value ? 'Recent best' : 'Best'))
const prTargetLabel = computed(() =>
  isRecentBaseline.value ? 'To Beat Your Recent Best' : 'To Beat Your Est. 1RM',
)
const prBadgeLabel = computed(() => (isRecentBaseline.value ? 'New recent best!' : 'New PR!'))
// Rest timer controller — all timer state and logic extracted into composable
const timerCtrl = useRestTimerController(
  () => { skipToNextSet() },
  showUndo,
)

// Post-save ceremony (LIFT-1448) — the single celebration a
// save earns, its single haptic, and the rest-timer autostart. `saveSet` keeps
// validation, the store write and the form reset.
const { captureSetCeremony, runSetCeremony } = useSetLogCeremony({
  startRestTimer: () => { timerCtrl.startRestTimer() },
})

// Screen Wake Lock — keep display on during active workouts
import { useWakeLock } from '../composables/useWakeLock'
import { usePreferencesStore } from '../stores/preferences'
import { isExploringSampleData } from '../lib/sampleData'
const _prefs = usePreferencesStore()
const wakeLockEnabled = computed(() => _prefs.experience.screenWakeLock !== false)

// ── Fresh-start transition card ─────────────────────────────────
// Shown after user clears sample data, dismissed on first exercise add
const showFreshStart = ref(localStorage.getItem('fresh-start') === 'true')
function onFreshStart() { showFreshStart.value = true }
onMounted(() => { window.addEventListener('fresh-start', onFreshStart) })
onUnmounted(() => { window.removeEventListener('fresh-start', onFreshStart) })
watch(() => store.exercises.length, (len) => {
  if (len > 0 && showFreshStart.value) {
    localStorage.removeItem('fresh-start')
    showFreshStart.value = false
  }
})

// ── View toggle ──────────────────────────────────────────────────
const listView = ref<'exercises' | 'timeline'>(
  (localStorage.getItem('wt-list-view') as 'exercises' | 'timeline') || 'exercises'
)
watch(listView, v => localStorage.setItem('wt-list-view', v))

// ── Timeline view (extracted to WorkoutTimeline.vue) ────────────
/** Timeline rows carry only the exercise id — resolve it before opening the edit modal. */
function onTimelineEditSet(exerciseId: string, set: WorkoutSet) {
  const exercise = store.exercises.find(e => e.id === exerciseId)
  if (exercise) openEditModal(exercise, set)
}


const allGyms = computed(() => _prefs.gyms)

// ── Gym / search / tag filtering (LIFT-915) ──────────────────────
// The whole filter stack — its state, its device-local persistence, and every
// list derived from it — lives in `useExerciseFilters`. The three branch
// points matter here: `exercisesByRecency` feeds the quick-log picker (gym
// only), `planScopeExercises` feeds the session-plan card (gym + tags, store
// order), and `filteredExercises` feeds the main list (everything).
const {
  searchQuery,
  activeTagFilters,
  activeGymFilter,
  effectiveGymFilter,
  tagCounts,
  filteredTags,
  exercisesByRecency,
  filteredExercises,
  planScopeExercises,
  searchResultAnnouncement,
  isFilteringActive,
  toggleGymFilter,
  toggleTagFilter,
  clearSearchAndTags,
} = useExerciseFilters({
  activeExercises: () => store.activeExercises,
  allTags: () => store.allTags,
  allGyms: () => allGyms.value,
})

/**
 * Screen-reader confirmation for the set-save path (#1148, WCAG 2.2 SC 4.1.3
 * Status Messages). The log-set modal stays open with cleared fields after a
 * save, so a sighted user sees the freshly-emptied form as feedback, but a
 * blind user gets nothing — no toast, no focus move, no announcement. This
 * string feeds a persistent polite live region inside the modal; `announceSet`
 * sets it (clearing first so an identical re-log still re-fires the region).
 */
const setLogAnnouncement = ref('')
function announceSet(message: string) {
  setLogAnnouncement.value = ''
  nextTick(() => { setLogAnnouncement.value = message })
}

// ── Guided session plan (#1256) ─────────────────────────────────
const sessionPlan = computed(() => buildSessionPlan(planScopeExercises.value, today.value))

/** "Repeat last Push session" when exactly one tag filter narrows the scope. */
const sessionPlanLabel = computed(() =>
  activeTagFilters.value.length === 1
    ? `Repeat last ${activeTagFilters.value[0]} session`
    : 'Repeat last session'
)

function logFromSessionPlan(exerciseId: string) {
  logEvent('session_plan_item_tapped', {})
  openLogForExercise(exerciseId)
}

/** Total exercise count, shown in the "Workouts" header stats. */
const totalExercises = computed(() => store.activeExercises.length)

/**
 * Sets logged on the local "today" date — drives the Finish workout affordance.
 * Reads the store's sets-per-day index rather than rescanning every set on each
 * store change, i.e. on every logged set (LIFT-1237).
 */
const setsLoggedToday = computed(() => store.setsLoggedOn(today.value))

/** When non-null, renders the WorkoutCompleteView overlay for that date. */
const workoutCompleteDate = ref<string | null>(null)
const workoutCompleteSummary = computed(() => {
  const d = workoutCompleteDate.value
  if (!d) return null
  return buildSessionSummary({
    rawDate: d,
    exercises: store.exercises,
    baseline: prBaselineDate.value,
    toDisplayUnits: displayWeight,
    unitLabel: weightUnit.value,
  })
})
function openWorkoutComplete() {
  workoutCompleteDate.value = todayISO()
  impactLight()
  playSound('success')
  logEvent('workout_complete_view_opened', { sets: setsLoggedToday.value })
}

/** Seven days ago. Re-read when the day rolls over, not just when a set lands. */
const freshPRCutoff = computed(() => {
  void today.value
  return Date.now() - 7 * 86400000
})

/** Exercises whose baseline-relative PR was achieved in the last 7 days. */
const prsThisWeek = computed(() => {
  const weekAgo = freshPRCutoff.value
  let count = 0
  for (const e of store.exercises) {
    const pr = store.getExercisePRSet(e.id, prBaselineDate.value)
    if (pr && new Date(pr.date).getTime() >= weekAgo) count++
  }
  return count
})

/**
 * Weekly goal indicator — counts unique training days in the current Mon–Sun week
 * and compares against the user's weeklyTarget from the progression store.
 */
const weeklyGoalInfo = computed(() =>
  computeWeeklyGoal(store.exercises, progressionStore.weeklyTarget, new Date(today.value + 'T12:00:00')),
)

/**
 * Consecutive-week streak count (LIFT-1109). `streakWeeks` reflects completed
 * Mon–Sun weeks that met the target and is otherwise only surfaced on share
 * cards; a streak reinforces the habit in proportion to how often it's seen, so
 * mirror it into the header. 0 → hidden (no streak to lose yet).
 */
const weekStreak = computed(() => progressionStore.streakWeeks)

/** Only a streak that exists can be at risk: a new account has none to lose. */
const streakAtRisk = computed(() => weekStreak.value >= 1 && !!weeklyGoalInfo.value?.atRisk)

/**
 * Per-row presentation data for the main exercise list: last set summary,
 * time-ago, and whether the current baseline-relative PR was set this week
 * (drives the "NEW PR" gold badge in the card).
 */
/**
 * A stored set's load in the words the history surfaces use — "Bodyweight",
 * "+25 lbs", "135 lbs" (LIFT-1373). The exercise-row meta and the post-save
 * announcement both read a set back, so both go through the one formatter.
 */
function setLoadLabel(
  set: { weight: number; bodyweight?: number },
  exercise?: Pick<Exercise, 'bodyweightLoaded'> | null,
): string {
  return formatSetLoad(set, exercise, { displayWeight, unit: weightUnit.value })
}

/**
 * The session-plan row's headline — the heaviest set of the day being repeated
 * (#1256). It is a READ-BACK of a logged set, not a suggestion, so it takes the
 * bodyweight that set captured rather than today's (LIFT-1373's rule: the label
 * describes what the number came from). `SessionPlanItem.topSet` is flattened
 * away from its exercise, hence the lookup for the flag.
 */
function planTopSetLoad(item: SessionPlanItem): string {
  const top = item.topSet
  if (!top) return ''
  return setLoadLabel(
    { weight: top.weightLbs, bodyweight: top.bodyweight },
    store.exercises.find(e => e.id === item.exerciseId),
  )
}

interface ExerciseRowMeta {
  /** Pre-formatted load (LIFT-1373) — "Bodyweight", "+25 lbs", "135 lbs". */
  lastSet: { load: string; reps: number; date: string } | null
  timeAgo: string | null
  isNewPRBadge: boolean
  /** Everything above as one string: the row's `v-memo` dependency, so a field
   *  added here can't be rendered stale by a memo that doesn't list it. */
  key: string
}

function computeRowMeta(ex: Exercise): ExerciseRowMeta {
  if (ex.sets.length === 0) return { lastSet: null, timeAgo: null, isNewPRBadge: false, key: '' }
  // The latest DAY, not the last array element: a set backfilled for last week
  // is appended after today's, and the row must agree with the recency sort
  // that placed it (#936). Within a day the array order is the logging order.
  let last = ex.sets[0]
  let lastDay = setDayKey(last.date)
  for (const s of ex.sets) {
    const day = setDayKey(s.date)
    if (day >= lastDay) { last = s; lastDay = day }
  }
  const prSet = store.getExercisePRSet(ex.id, prBaselineDate.value)
  const isFreshPR = !!prSet && new Date(prSet.date).getTime() >= freshPRCutoff.value
  const load = setLoadLabel(last, ex)
  const timeAgo = formatTimeAgo(lastDay)
  return {
    lastSet: { load, reps: last.reps, date: last.date },
    timeAgo,
    isNewPRBadge: isFreshPR,
    key: [load, last.reps, timeAgo, isFreshPR].join('|'),
  }
}

/**
 * Per-row meta for every visible exercise, computed once per render pass and
 * keyed by id (#1112). The template reads each row's meta up to 5× (badge, last
 * set weight/reps, time-ago); computing it here — instead of calling a helper
 * per template binding — collapses the per-row `getExercisePRSet` + date math
 * from 5 invocations down to 1. Recomputes only when the visible list, the PR
 * baseline, or a set changes (all reactive deps below).
 */
const rowMetaByExercise = computed<Record<string, ExerciseRowMeta>>(() => {
  const map: Record<string, ExerciseRowMeta> = {}
  for (const ex of filteredExercises.value) {
    map[ex.id] = computeRowMeta(ex)
  }
  return map
})

// ── Exercise detail modal (extracted to ExerciseDetailModal.vue) ──
const detailExerciseId = ref<string | null>(null)

// ── Swipe-to-dismiss for log-set sheet (step 5f) ────────────────
// Drag the handle (or the sheet body, when not scrolled) down past
// 100px to close the sheet. Uses the same composable as the detail
// modal so the gesture feels consistent across the app.
const logSheetEl = ref<HTMLElement | null>(null)
const logSheetHandleEl = ref<HTMLElement | null>(null)
const logSwipe = useSwipeToDismiss({
  threshold: 100,
  onDismiss: () => closeModal(),
})

function openDetailModal(id: string) {
  // Opening any exercise is exactly the action the explore-path chart tip
  // encourages, so retire it once the user has done so (LIFT-1086).
  if (hasSampleData.value && !chartTipDismissed.value) dismissChartTip()
  detailExerciseId.value = id
}

// From the log-set modal header: jump to the exercise's set history.
// The log sheet and detail modal share a z-index, so this is a swap
// (close the sheet, open the detail) rather than a stack. The detail
// modal's "+ Log Set" footer is the labelled path back to logging.
function openHistoryFromLog() {
  const id = selectedExerciseId.value
  if (!id || id === '__new__') return
  closeModal()
  openDetailModal(id)
}

/** Relative time string used on the main exercise list ("today", "yesterday", "4 days ago"). */
function formatTimeAgo(dayKey: string): string {
  const days = daysBetweenISO(dayKey, today.value)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days} days ago`
  if (days < 30) return `${Math.floor(days / 7)}w ago`
  return formatHistoryDate(dayKey, today.value)
}

// ── Log / Edit modal state ────────────────────────────────────────
const weightInputEl = ref<HTMLInputElement | null>(null)
const repsInputEl = ref<HTMLInputElement | null>(null)
const showModal = ref(false)
/**
 * Bumped per logged set to play the check over the Save button; doubles as its
 * `:key` so back-to-back saves restart it. 0 = nothing to show.
 */
const saveTick = ref(0)


// ── The log sheet's parts ─────────────────────────────────────────
// `draft` is the set being typed. The rest read it: the plates loaded, what the
// weight field means once bodyweight counts, the usual sets with their one-tap
// save, what would beat the lifter's best, and the "New Exercise" fields.
const draft = useSetDraft()
const {
  editingSet, selectedExerciseId, date, weightStr, repsStr, weight, reps,
  isEditMode, isLogForExercise, selectedExercise, selectedExerciseName,
} = draft

const plateStack = usePlateStack(draft)
const {
  currentPlates, previousPlates, plateMode,
  currentBarWeight, isPerSide, activeDenominations, plateCounts,
  platesForWeight, syncPlateWeight, syncPlatesFromWeight, addPlate, removePlate,
} = plateStack

const addedLoad = useAddedLoad(draft)
const {
  bodyweightFoldLbs, isAddedWeightField, weightIsLoggable, typedLoadLabel,
  suggestionLoadSet, addedLoadValue, addedLoadLabel,
} = addedLoad

const ladder = useUsualLadder(draft, plateStack)
const {
  usualLadder, ladderActive, rungStates, nextRungIndex, ladderLabel, openLadder, closeLadder,
  overloadNudge, settleNudgeOutcome, acceptOverloadNudge, recordNudgeAcceptIfAny,
} = ladder

const {
  lastSession, lastSessionPlan, lastSessionDiffers, lastSessionStates,
  nextSet, repeatableSet, ghostArmed, pauseGhost, resetGhost,
  adoptWeight, weightIsAdopted, fillSet,
} = useNextSet(draft, plateStack, ladder, computed(() => currentLens.value === 'last'))

const {
  liveEstimate, establishedBest, isNewPR, wouldBePR, prTargetWeight, prTargetReps, bodyweightBeatsPRTarget,
  bestRepsAtWeight, bestWeightAtReps,
} = useSetTargets(draft, addedLoad)

const {
  newExerciseName, newExerciseTags, newExerciseTagInput, newExerciseGyms, newExerciseGymInput,
  newExercisePlateMode, newExercisePlateCountMode, newExerciseBarWeight,
  EXERCISE_SUGGESTIONS_ID, suggestionOptionId, exerciseSuggestions, suggestionsOpen,
  activeSuggestionIndex, activeSuggestionId, onExerciseNameKeydown, selectExerciseSuggestion,
  newTagAdding, startNewTagAdd, addNewExerciseTag, finishNewTagAdd,
  allNewExerciseTags, toggleNewExerciseTag,
  newGymAdding, startNewGymAdd, addNewExerciseGym, finishNewGymAdd, toggleNewExerciseGym,
  clearNewExercise, resetNewExercisePlates, createNewExercise,
} = useNewExerciseForm()

// ── Intensity lens: PR/1RM-anchored weight × reps table (#770) ─────
// A slider picks an intensity (% of the exercise's best e1RM); the table shows,
// per rep count, the lightest LOADABLE weight whose e1RM MEETS OR BEATS that
// intensity (ceiled to a plate increment). Ceiling is what lets one lens span
// warmups (low %) through PR-beating loads (100%) — the former separate "PR"
// table is just this table read at 100%. Reps are NOT prescribed — the user
// taps the row matching their planned reps; each row carries its e1RM.
const INTENSITY_DEFAULT_PCT = 80
const INTENSITY_STEP = 5
const intensityPct = ref(INTENSITY_DEFAULT_PCT)
const intensityUsed = ref<Record<number, boolean>>({})

// `intensityUsed` is keyed by row index; moving the slider rebuilds the table
// with new weights at the same indices, so a stale "used" highlight would lie.
// Clear it whenever the intensity changes.
watch(intensityPct, () => { intensityUsed.value = {} })

// Anchor: the exercise's best e1RM (its PR) — same source as the PR lens.
const intensityOneRM = computed<number | null>(() => {
  if (isEditMode.value || !isLogForExercise.value) return null
  const id = selectedExerciseId.value
  if (!id || id === '__new__') return null
  const pr = store.getExercisePR(id, prBaselineDate.value)
  return pr > 0 ? pr : null
})

const intensityMaxReps = computed<number>(() => {
  const ex = store.exercises.find(e => e.id === selectedExerciseId.value)
  return ex?.intensityMaxReps ?? DEFAULT_INTENSITY_MAX_REPS
})

// Global, user-configured intensity presets (Settings → Logging, #776).
// Rendered as tappable chips above the slider; tapping one sets intensityPct.
const intensityPresets = computed<number[]>(() => _prefs.intensityPresets)

const intensityTable = computed<IntensityRow[]>(() => {
  const oneRM = intensityOneRM.value
  if (oneRM === null) return []
  // The generator works in DISPLAY units — the same space as the bar and the
  // denominations it is handed (LIFT-1211). The canonical-lbs PR crosses that
  // boundary here and nowhere else: passing it raw alongside a kg bar and kg
  // plates mixed the two spaces, so a kg row labelled 69.2 filled the field
  // with 152.5 and one tap could save a fake all-time PR (LIFT-1315).
  return generateIntensityTable(displayWeight(oneRM), intensityPct.value, {
    barWeight: currentBarWeight.value,
    perSide: isPerSide.value,
    denominations: activeDenominations.value,
    maxReps: intensityMaxReps.value,
    plateMode: plateMode.value,
    unit: weightUnit.value,
    // The anchor is an EFFECTIVE 1RM but each row is filled into the weight
    // field, which means ADDED weight — the generator subtracts the fold before
    // it ceils so the number it hands back is actually loadable (#1328). The
    // fold is canonical lbs and crosses into display units here, the same
    // boundary the 1RM crosses above; passing it raw would re-create exactly the
    // mixed-space bug LIFT-1315 fixed (a kg user's 180 lb bodyweight read as
    // 180 kg of base load, emptying the table).
    baseLoad: displayWeight(bodyweightFoldLbs.value),
  })
})

// ── Consolidated "Suggestions" drawer (#759 / #770) ───────────────
// One segmented disclosure over every "what should my next set be?" lens —
// routine ladder / last-session quick-fill and the PR-anchored intensity table
// (which spans warmups → PR-beating at 100%) — instead of stacked cards.
// `suggestionLenses` lists what's
// available; `currentLens` self-heals if the selected lens loses its data. The
// drawer opens expanded on the quick-fill lens (routine/last) so the one-tap
// ghost-arm flow is never a tap away.
type SuggestionLens = 'routine' | 'last' | 'intensity'
const suggestionsExpanded = ref(false)
const activeLens = ref<SuggestionLens>('routine')

// Lenses available in the Suggestions drawer, in display order. Last session
// sits beside a detected routine only when the two differ; the intensity lens appends whenever there's a 1RM to anchor to
// (the slider may land on an empty table at extreme positions — that's fine,
// it's transient). The former separate "PR" lens is now the 100% end of the
// intensity slider (ceiling rounding), so there's nothing extra to push (#770).
const suggestionLenses = computed<SuggestionLens[]>(() => {
  if (isEditMode.value || !isLogForExercise.value) return []
  const lenses: SuggestionLens[] = []
  if (ladderActive.value) lenses.push('routine')
  if (lastSessionDiffers.value) lenses.push('last')
  if (intensityOneRM.value !== null) lenses.push('intensity')
  return lenses
})

// The effectively-shown lens: the user's selection if still available, else the
// first available lens. Keeps the body coherent when data shifts (e.g. backdate
// drops the routine lens) without needing a watcher to reset activeLens.
const currentLens = computed<SuggestionLens | null>(() => {
  const lenses = suggestionLenses.value
  if (!lenses.length) return null
  return lenses.includes(activeLens.value) ? activeLens.value : lenses[0]
})

/** Load an intensity row into the inputs (mirrors fillSet's plate handling). */
function fillFromIntensity(row: IntensityRow, index: number) {
  if (plateMode.value && row.plates) {
    currentPlates.value = [...row.plates]
    syncPlateWeight()
  } else {
    // Already display units — the same space weightStr is read in.
    weightStr.value = String(row.weight)
  }
  repsStr.value = String(row.reps)
  intensityUsed.value = { ...intensityUsed.value, [index]: true }
  impactLight()
}

// ── Usual ladder: routine-aware quick-fill + ghost logging (#741) ──
// Keep the highlighted "next" chip visible as the user works up the ladder.
// HORIZONTAL ONLY: scrollIntoView() would scroll every ancestor, including the
// vertical modal — yanking the inputs (and the just-saved confirmation) off
// screen after each save (#780). We scroll the chip row by itself instead.
const ladderChipsEl = ref<HTMLElement | null>(null)
const lastSessionChipsEl = ref<HTMLElement | null>(null)
const nextChipIndex = computed(() =>
  currentLens.value === 'last' ? lastSessionStates.value.indexOf('next') : nextRungIndex.value,
)
watch(nextChipIndex, async (idx) => {
  if (idx < 0 || !showModal.value) return
  await nextTick()
  const container = ladderChipsEl.value ?? lastSessionChipsEl.value
  const el = container?.querySelector<HTMLElement>('.wtPrevSessionChipNext')
  if (!container || !el) return
  const delta = ladderChipScrollLeft(
    container.getBoundingClientRect(),
    el.getBoundingClientRect(),
  )
  if (delta === 0) return
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  container.scrollBy({ left: delta, behavior: reduced ? 'auto' : 'smooth' })
})

// ── Plate calculator state ──────────────────────────────────────
const plateNumpadOverride = ref(false)

// ── Plate calculator hint (LIFT-388) ────────────────────────────
const PLATE_HINT_KEY = 'plate-calc-hint-dismissed'
const plateHintDismissed = ref(!!localStorage.getItem(PLATE_HINT_KEY))

const showPlateHint = computed(() =>
  !plateHintDismissed.value &&
  !plateMode.value &&
  !isEditMode.value &&
  isLogForExercise.value
)

function dismissPlateHint() {
  plateHintDismissed.value = true
  localStorage.setItem(PLATE_HINT_KEY, 'true')
}

function openSettingsFromHint() {
  dismissPlateHint()
  const ex = store.exercises.find(e => e.id === selectedExerciseId.value)
  if (ex) openEditExerciseModal(ex)
}

// ── Explore-path chart-discovery tip (LIFT-1086) ────────────────
// The "Explore first" onboarding path seeds a rich sample journey, but the
// only cue a new user sees frames the data as something to delete. Nudge them
// to open an exercise and view its progress chart — the demonstrative payoff.
// Gated on the sample-data flag so it never appears for real users, and shown
// once (dismissed on the first exercise open or via the × button). The flag
// alone is not enough: clearing the sample data keeps the user's own exercises
// now (LIFT-1527), and a flag read once at setup would leave the tip pointing
// at them. So the tip also needs a sample exercise to still be in the list.
const CHART_TIP_KEY = 'explore-chart-tip-dismissed'
const chartTipDismissed = ref(!!localStorage.getItem(CHART_TIP_KEY))
const exploringSampleData = isExploringSampleData()
const hasSampleData = computed(() => exploringSampleData && store.exercises.some(e => e.sample))

const showChartTip = computed(() =>
  hasSampleData.value &&
  !chartTipDismissed.value &&
  listView.value === 'exercises' &&
  filteredExercises.value.length > 0
)

function dismissChartTip() {
  chartTipDismissed.value = true
  localStorage.setItem(CHART_TIP_KEY, 'true')
}

/**
 * Typing reps keeps the offered weight. Runs before `v-model`'s own listener,
 * while the set is still offered, and must store the typed value itself: the
 * browser lets Vue re-render between the two listeners, which would write the
 * old empty value back over the first digit.
 */
function onRepsInput(event: Event) {
  adoptWeight()
  repsStr.value = (event.target as HTMLInputElement).value
}

/**
 * Typing over a weight the sheet filled in replaces it: 190 over 185 must not
 * read 185190. The field shows it selected, but Safari drops that selection
 * once the tap ends, so the first character typed also replaces the text itself.
 * A second tap means the lifter is placing the caret to edit, which ends both.
 */
let replaceOnType = false
let focusingTap = false
function onWeightFocus() {
  replaceOnType = focusingTap = weightIsAdopted.value
  if (replaceOnType) weightInputEl.value?.select()
}
function onWeightClick() {
  if (!focusingTap) replaceOnType = false
  else setTimeout(() => { if (replaceOnType) weightInputEl.value?.select() })
  focusingTap = false
}
/** Runs before `v-model`'s own listener, which then reads the replaced text. */
function onWeightInput(event: Event) {
  const typed = (event as InputEvent).inputType === 'insertText' ? (event as InputEvent).data : null
  if (replaceOnType && typed) (event.target as HTMLInputElement).value = typed
  replaceOnType = false
}

function adjustReps(delta: number) {
  // From an offered set, step off its reps and keep its weight.
  const current = reps.value ?? (ghostArmed.value ? nextSet.value!.reps : 0)
  adoptWeight()
  const next = Math.max(0, Math.min(MAX_REPS, current + delta))
  if (next === 0) {
    repsStr.value = ''
  } else {
    repsStr.value = String(next)
  }
}

/** Clears the weight field from the logSetFieldClear × button (05-logset-platecalc.png). */
function clearWeight() {
  weightStr.value = ''
  weightInputEl.value?.focus()
}

/** True when the weight input has a non-empty numeric value — drives the gold
 *  border on the weight card and the visibility of the × clear button. */
const weightHasValue = computed(() => weightStr.value.trim().length > 0)

function loadPRTarget() {
  if (!prTargetWeight.value) return
  // prTargetWeight is display units, same space as the denoms and bar (LIFT-1211).
  const target = prTargetWeight.value
  const denoms = activeDenominations.value
  const barWt = currentBarWeight.value
  // Smallest weight increment: smallest plate × 2 for per-side, × 1 for total
  const smallestIncrement = denoms[denoms.length - 1] * (isPerSide.value ? 2 : 1)
  // Round up to nearest achievable weight above bar
  const plateWeight = target - barWt
  if (plateWeight <= 0) {
    currentPlates.value = []
    syncPlateWeight()
    return
  }
  const roundedPlateWeight = Math.ceil(plateWeight / smallestIncrement) * smallestIncrement
  const roundedTotal = barWt + roundedPlateWeight
  const plates = platesForWeight(roundedTotal)
  if (plates) {
    currentPlates.value = plates
    syncPlateWeight()
  }
}

function loadPRTargetReps() {
  if (!prTargetReps.value || prTargetReps.value < 1) return
  repsStr.value = String(prTargetReps.value)
}

/** `prTargetReps === 0` means any rep at this weight beats the baseline, so the
 *  card's payload is a single rep. Named rather than inlined because it is bound
 *  from three places (click + Enter + Space, LIFT-1305). */
function loadSinglePRTargetRep() {
  repsStr.value = '1'
}

/** `bodyweightBeatsPRTarget`'s payload: add nothing (LIFT-1330). */
function loadBodyweightOnlyTarget() {
  weightStr.value = '0'
}

/**
 * A suggested set's load and reps — ONE derivation for a chip's visible text
 * and its `aria-label`. Those are separate strings at every call site and they
 * drift (LIFT-1349 nearly split `WorkoutTimeline`'s pair), which is the same
 * reason the words live in a formatter rather than a phrase per surface.
 */
function setLoadText(set: PlannedSet): string {
  return `${addedLoadValue(displayWeight(set.weightLbs))} × ${set.reps}`
}

/**
 * The ghost-arm Save label — what one tap commits, spelled out because the
 * fields are deliberately left empty and only the placeholders hint at it.
 *
 * This is the one slot the word does not fit, and the constraint is real: the
 * button's text IS its accessible name, and it sits at `flex: 1` beside Done in
 * a full-bleed action bar — about 147px of text room on a 390px iPhone, where
 * "Save Bodyweight × 12" measures ~149px at `--font-subhead` semibold. The word
 * would wrap the button to two lines and shove the sticky bar up the sheet. A
 * chip may be as wide as its contents (that row scrolls, and the gym/tag chip
 * rows already carry whole names); a button in a two-up bar may not.
 *
 * So a bodyweight-only rung names the REPS — the whole of what the tap decides
 * when there is no weight to add. Short, true, and needing no abbreviation the
 * app uses nowhere else, which is what "BW × 12" would have been 100px from a
 * card that spells the word out. The word is still on screen either way: the
 * chip this label restates is highlighted as next and reads "Bodyweight × 12".
 */
const ghostSaveLabel = computed(() => {
  const set = nextSet.value
  if (!set) return 'Save'
  const display = displayWeight(set.weightLbs)
  if (isBodyweightOnlyLoad(suggestionLoadSet(display), selectedExercise.value)) {
    return `Save ${set.reps} rep${set.reps === 1 ? '' : 's'}`
  }
  return `Save ${setLoadText(set)}`
})

/** Visible label on the weight card, and the stem of its accessible name. */
const weightFieldLabel = computed(() => (isAddedWeightField.value ? 'Added' : 'Weight'))

/**
 * Accessible name. Starts with the visible label so speech input can still
 * address the field by what it reads (WCAG 2.5.3), but says "weight" too —
 * "Added" alone, announced without the card around it, names nothing.
 */
const weightFieldAriaLabel = computed(() => (isAddedWeightField.value ? 'Added weight' : 'Weight'))

/**
 * "135" is a barbell's placeholder — on a pull-up it implies a load the lifter
 * is supposed to add, which is half of why added-0 looked forbidden. "0" names
 * the ordinary value instead. It stays a placeholder, not a default: an empty
 * field is still empty (Save disabled), and that gap is what keeps the
 * "what should I add?" to-beat card on screen.
 */
const weightFieldPlaceholder = computed(() => {
  if (ghostArmed.value) return String(displayWeight(nextSet.value!.weightLbs))
  return isAddedWeightField.value ? '0' : '135'
})

const newBarWeightEditing = ref(false)
const newBarWeightInputEl = ref<HTMLInputElement | null>(null)
// "Went for one more rep and missed it" for the set being logged/edited (#1271).
// Off by default and cleared after every save — the annotation describes ONE
// set, so carrying it to the next one would silently over-report effort.
const attemptedNextRep = ref(false)

/**
 * The rep count this save will actually commit: what's typed, or the armed
 * set when both fields are empty. Drives the toggle's label so it names
 * the rep that was attempted ("Went for rep 9") rather than an abstract "+1".
 */
const effortLoggedReps = computed<number | null>(() => {
  if (reps.value !== null && reps.value > 0) return reps.value
  if (ghostArmed.value) return nextSet.value!.reps
  return null
})

const nextRepToggleLabel = computed(() =>
  effortLoggedReps.value !== null
    ? `Went for rep ${effortLoggedReps.value + 1}`
    : 'Went for one more',
)
// Remembers the last date the user manually set when logging, so the modal
// re-opens to that date rather than always resetting to today.
const lastLogDate = ref(todayISO())

// How long a remembered date outlives the day it was chosen on. Long enough
// that a session running past midnight stays on the day it started, short
// enough that it is gone by the next morning.
const REMEMBERED_DATE_MS = 3 * 60 * 60 * 1000
let rememberedOn = todayISO()
let rememberedAt = Date.now()

/** Stamp the remembered date as in use: a set was just saved, or a date picked. */
function touchRememberedDate() {
  rememberedOn = todayISO()
  rememberedAt = Date.now()
}

/** True once the remembered date belongs to a session from an earlier day. */
function isRememberedDateStale(): boolean {
  return rememberedOn !== todayISO() && Date.now() - rememberedAt > REMEMBERED_DATE_MS
}

/**
 * The date a log sheet opens on. This component stays mounted for as long as
 * the app does, so without the staleness check a phone resumed the next morning
 * opened every sheet on yesterday and filed the whole session there.
 */
function resumeLogDate(): string {
  if (isRememberedDateStale()) {
    lastLogDate.value = todayISO()
    touchRememberedDate()
  }
  return lastLogDate.value
}

// The same for a sheet that was left open: move it on to today with the day.
watch(today, (now) => {
  if (!showModal.value || isEditMode.value || !isRememberedDateStale()) return
  date.value = now
  lastLogDate.value = now
  touchRememberedDate()
})

// Trigger the native date picker from a real user-gesture click. Needed
// because desktop Chrome doesn't open the picker on input-body clicks —
// only on the built-in calendar icon — and our input is opacity:0. On iOS,
// tapping the input opens its picker natively, but showPicker() within
// the gesture is a harmless no-op if the native picker is already opening.
function tryShowDatePicker(e: MouseEvent) {
  const el = e.currentTarget as HTMLInputElement
  try { el.showPicker() } catch { /* unsupported or gesture-less; native tap handles it */ }
}



const dateDisplay = computed(() => {
  if (!date.value || date.value === today.value) return 'Today'
  if (daysBetweenISO(date.value, today.value) === 1) return 'Yesterday'
  return new Date(date.value + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
})

const modalTitle = computed(() => {
  if (isEditMode.value) return 'Edit Set'
  if (selectedExerciseId.value === '__new__') return 'New Exercise'
  return selectedExerciseName.value || 'Log a Set'
})

// Open modal to log a brand-new exercise
function openNewExerciseModal() {
  editingSet.value = null
  selectedExerciseId.value = '__new__'
  clearNewExercise()
  resetNewExercisePlates()
  // Seed membership from the gym you're filtered to (#984). Creating an
  // exercise while filtered to a gym almost always means "I do this here",
  // and the alternative default is the silent failure this feature exists to
  // fix: unassigned shows under EVERY filter, so the new exercise would leak
  // to the other gym with nothing on screen suggesting it needs fixing. The
  // seeded chip renders selected, so it stays visible and one tap undoes it.
  newExerciseGyms.value = effectiveGymFilter.value ? [effectiveGymFilter.value] : []
  date.value = resumeLogDate()
  showModal.value = true
}

const timelineLogPicking = ref(false)

function openTimelineLogModal() {
  timelineLogPicking.value = true
}

function pickExerciseForLog(exerciseId: string) {
  timelineLogPicking.value = false
  openLogForExercise(exerciseId)
}

/** "New exercise" row inside the picker — closes the picker and opens the
 *  new-exercise flow instead of an existing exercise. */
function pickNewExerciseFromPicker() {
  timelineLogPicking.value = false
  openNewExerciseModal()
}

// Open modal pre-targeted at a specific existing exercise
function openLogForExercise(exerciseId: string) {
  editingSet.value = null
  selectedExerciseId.value = exerciseId
  attemptedNextRep.value = false
  intensityUsed.value = {}
  intensityPct.value = INTENSITY_DEFAULT_PCT
  date.value = resumeLogDate()
  openLadder(exerciseId)
  // Default the Suggestions drawer to the first available lens, opened only
  // when that lens is a quick-fill (routine/last) so the one-tap ghost-arm flow
  // is immediate; intensity/PR-only states start collapsed (clean surface).
  const lenses = suggestionLenses.value
  activeLens.value = lenses[0] ?? 'routine'
  suggestionsExpanded.value = lenses[0] === 'routine' || lenses[0] === 'last'
  settleNudgeOutcome(exerciseId)
  // Initialize plate calculator: prefer the set Save would offer, else last set
  const exercise = store.exercises.find(e => e.id === exerciseId)
  if (exercise?.inputMode === 'plates') {
    const lastSet = exercise.sets.length > 0 ? exercise.sets[exercise.sets.length - 1] : null
    const seedWeight = nextSet.value?.weightLbs ?? lastSet?.weight ?? null
    if (seedWeight !== null) {
      // Seed in DISPLAY units against the same bar the plate card reads — this
      // is `syncPlatesFromWeight` applied to the seed, so the opening stack and
      // the weight field agree. It used to decompose the canonical-lbs seed
      // against a hardcoded 45 lb bar and kg denominations: the last surviving
      // instance of the LIFT-1211 mixing, and a third answer to "which bar?"
      // beside `currentBarWeight` (LIFT-1223). A kg user opening a 132 lb lift
      // got a stack for a bar 25 kg heavier than the one the total was computed
      // from — usually unloadable, so the card opened blank under a filled
      // weight field and then silently repopulated 250ms later when the
      // weightStr watcher recomputed it correctly. Routed through
      // `platesForWeight` so the seed carries the loading mode too (LIFT-1312).
      const seedDisplay = displayWeight(seedWeight)
      const plates = platesForWeight(seedDisplay)
      currentPlates.value = plates || []
      previousPlates.value = plates || []
      weight.value = seedDisplay
    } else {
      currentPlates.value = []
      previousPlates.value = []
    }
  } else {
    currentPlates.value = []
    previousPlates.value = []
  }
  showModal.value = true
}

// Open modal to edit an existing set
function openEditModal(exercise: Exercise, set: WorkoutSet) {
  editingSet.value = { exerciseId: exercise.id, setId: set.id }
  selectedExerciseId.value = exercise.id
  date.value = setDayKey(set.date)
  weight.value = displayWeight(set.weight)
  reps.value = set.reps
  attemptedNextRep.value = set.attemptedNextRep === true
  showModal.value = true
}

function closeModal() {
  // Save the current date before resetting so subsequent log modals default to it.
  // Only do this in log mode — edit mode dates shouldn't affect the default.
  if (!isEditMode.value) {
    lastLogDate.value = date.value
  }
  showModal.value = false
  saveTick.value = 0
  timerCtrl.editingPresets.value = false
  setLogAnnouncement.value = ''
  editingSet.value = null
  selectedExerciseId.value = ''
  clearNewExercise()
  weight.value = null
  reps.value = null
  attemptedNextRep.value = false
  date.value = todayISO()
  plateNumpadOverride.value = false
  suggestionsExpanded.value = false
  activeLens.value = 'routine'
  closeLadder()
  resetGhost()
}

// ── Rest timer (state lives in timerCtrl composable) ────────────
// Keep screen awake while the rest timer is running or the log-set modal is open
const wakeLockNeeded = computed(() => timerCtrl.timerActive.value || showModal.value)
useWakeLock(wakeLockNeeded, wakeLockEnabled)

function skipToNextSet() {
  timerCtrl.stopTimer()
  date.value = resumeLogDate()
}

function onOverlayClick() {
  if (timerCtrl.editingPresets.value) {
    timerCtrl.editingPresets.value = false
  } else {
    closeModal()
  }
}

function dismissTimer() {
  timerCtrl.stopTimer()
  closeModal()
}

function openRestTimer() {
  showModal.value = true
  if (!timerCtrl.timerActive.value) {
    timerCtrl.startRestTimer()
  }
}


function lensLabel(lens: SuggestionLens): string {
  switch (lens) {
    case 'routine': return 'Routine'
    case 'last': return 'Last'
    case 'intensity': return 'Intensity'
  }
}

// Collapsed-header summary: the names of the available lenses (e.g.
// "Routine · Intensity") so the drawer advertises its contents at a glance.
const suggestionHeaderSub = computed(() => suggestionLenses.value.map(lensLabel).join(' · '))

const hasSetData = computed(() => weightIsLoggable.value && weight.value! <= MAX_WEIGHT && reps.value !== null && reps.value >= 1 && reps.value <= MAX_REPS)

const canSave = computed(() => {
  if (isEditMode.value) return hasSetData.value
  if (selectedExerciseId.value === '__new__') return newExerciseName.value.length > 0
  return selectedExerciseId.value !== '' && (hasSetData.value || ghostArmed.value)
})

function saveSet() {
  if (!canSave.value) return
  if (isEditMode.value && editingSet.value && weight.value !== null && reps.value !== null) {
    const editExId = editingSet.value.exerciseId
    const editSetId = editingSet.value.setId
    confirmSave()
    // `undefined` leaves a recorded RPE exactly as it was: the log sheet no
    // longer edits RPE, but imported and older ratings must survive an edit.
    store.updateSet(editExId, editSetId, toLbs(weight.value), reps.value, date.value, undefined, attemptedNextRep.value)
    logEvent('set_edit')
    // `bodyweightFoldLbs` carries the edited set's own captured bodyweight
    // (updateSet preserves it), so the announcement describes the load that
    // was actually stored rather than today's weigh-in.
    const editLoad = setLoadLabel(
      { weight: toLbs(weight.value), bodyweight: bodyweightFoldLbs.value },
      selectedExercise.value,
    )
    announceSet(`Set updated: ${editLoad} × ${reps.value} rep${reps.value === 1 ? '' : 's'}`)
    closeModal()
  } else {
    let exerciseId: string = selectedExerciseId.value
    const isNew = exerciseId === '__new__'
    if (isNew) {
      const newId = createNewExercise()
      if (!newId) return
      exerciseId = newId
      selectedExerciseId.value = exerciseId
      logEvent('exercise_add')
    }
    const typedSet = hasSetData.value && weight.value !== null && reps.value !== null
    if (typedSet || ghostArmed.value) {
      // Ghost save: commit the offered set's canonical stored lbs directly — no
      // toLbs round-trip drift for kg users, so the set reinforces its cluster.
      const effWeightLbs = typedSet ? toLbs(weight.value!) : nextSet.value!.weightLbs
      const effReps = typedSet ? reps.value! : nextSet.value!.reps
      // Replaying a set can still be a PR when bests count recent months only.
      const wasPR = typedSet ? isNewPR.value : wouldBePR(effWeightLbs, effReps)
      pauseGhost()
      // Snapshot what the ceremony can't recover once the set is in the store:
      // the pre-log baseline PR (the burst's "old" number), whether the lifter
      // had ever logged anything (#762), and whether they'd ever hit a PR.
      const ceremonyBefore = captureSetCeremony(exerciseId)
      store.logSet(exerciseId, effWeightLbs, effReps, date.value, {
        attemptedNextRep: attemptedNextRep.value,
      })
      touchRememberedDate()
      recordNudgeAcceptIfAny(exerciseId, effWeightLbs)
      logEvent('set_log', { exercise: selectedExerciseName.value, isPR: wasPR })
      const loggedLoad = setLoadLabel(
        { weight: effWeightLbs, bodyweight: bodyweightFoldLbs.value },
        selectedExercise.value,
      )
      announceSet(`Logged ${selectedExerciseName.value}: ${loggedLoad} × ${effReps} rep${effReps === 1 ? '' : 's'}${wasPR ? ', new personal record' : ''}`)
      // Everything after the write — the ONE celebration this
      // save earns, its single haptic, and the rest-timer autostart — belongs to
      // the ceremony pipeline (LIFT-1448). The exclusion rules between the PR
      // burst, the first-set card and the weekly-goal banner are a tested matrix
      // in `src/lib/setCeremony.ts`, not four `if`s and a paragraph here.
      runSetCeremony(
        {
          exerciseId,
          exerciseName: selectedExerciseName.value,
          weightLbs: effWeightLbs,
          reps: effReps,
          rawDate: date.value || todayISO(),
          wasPR,
        },
        ceremonyBefore,
      )
      // An auto-started rest timer replaces the form, and is its own
      // confirmation; leaving a tick pending would replay it on return.
      if (!timerCtrl.timerActive.value) saveTick.value++
      // Clear fields and stay on the modal for the next set
      plateNumpadOverride.value = false
      attemptedNextRep.value = false
      if (plateMode.value) {
        // Keep plate config for next set (user adjusts, not reloads)
        previousPlates.value = [...currentPlates.value]
        reps.value = null
      } else {
        weight.value = null
        reps.value = null
      }
      // Ready for the next set, but only raise the keyboard for someone who is
      // typing. A one-tap routine save or a plate-calculator save never used it,
      // and it would cover the chips or plates they tap next.
      const typing = isTextEntry(document.activeElement) || (typedSet && !plateMode.value)
      if (typing || !isTouchPrimary()) nextTick(() => weightInputEl.value?.focus())
    } else {
      closeModal()
    }
  }
}

// ── Undo-able destructive actions ────────────────────────────────
function undoDeleteSet(exerciseId: string, set: WorkoutSet) {
  store.deleteSet(exerciseId, set.id, { sync: false })
  logEvent('set_delete')
  showUndo(
    'Set deleted',
    () => store.restoreSet(exerciseId, set),
    () => store.syncDeleteSet(set.id),
  )
}

function undoDeleteExercise(exercise: Exercise) {
  const saved = { ...exercise, sets: [...exercise.sets] }
  const idx = store.exercises.findIndex(e => e.id === exercise.id)
  if (detailExerciseId.value === exercise.id) detailExerciseId.value = null
  store.deleteExercise(exercise.id, { sync: false })
  logEvent('exercise_delete')
  showUndo(
    `"${saved.name}" deleted`,
    () => store.restoreExercise(saved, idx),
    () => store.syncDeleteExercise(saved),
  )
}

// ── Archive ────────────────────────────────────────────────────
const archivedOpen = ref(false)
const archivedListId = 'wt-archived-list'

function handleArchiveFromEdit() {
  const id = editTarget.value
  if (!id) return
  const ex = store.exercises.find(e => e.id === id)
  if (!ex) return
  const name = ex.name
  if (detailExerciseId.value === id) detailExerciseId.value = null
  store.archiveExercise(id)
  editTarget.value = null
  logEvent('exercise_archive')
  showUndo(
    `"${name}" archived`,
    () => store.unarchiveExercise(id),
    () => { /* commit: archive already applied — no-op */ },
  )
}

function handleUnarchiveFromEdit() {
  const id = editTarget.value
  if (!id) return
  store.unarchiveExercise(id)
  editTarget.value = null
  archivedOpen.value = false
  logEvent('exercise_unarchive')
}

function unarchiveExerciseFromList(exerciseId: string) {
  store.unarchiveExercise(exerciseId)
  logEvent('exercise_unarchive')
}

// ── Edit exercise modal (extracted to EditExerciseModal.vue) ─────
// The parent owns which exercise is being edited and applies the saved
// form to the store; the modal owns the transient form state.
const editTarget = ref<string | null>(null)

const editTargetExercise = computed<Exercise | null>(() =>
  store.exercises.find(e => e.id === editTarget.value) ?? null
)

function openEditExerciseModal(exercise: Exercise) {
  editTarget.value = exercise.id
}

function onEditExerciseSave(payload: EditExerciseSave) {
  if (!editTarget.value) return
  store.renameExercise(editTarget.value, payload.name)
  store.updateExerciseTags(editTarget.value, payload.tags)
  // Save input mode and plate settings
  store.setExerciseInputMode(editTarget.value, payload.plateMode ? 'plates' : 'numpad')
  if (payload.plateMode) {
    store.setExercisePlateCountMode(editTarget.value, payload.plateCountMode)
    store.setExerciseBarWeight(editTarget.value, payload.barWeight)
  }
  store.setExerciseIntensityMaxReps(editTarget.value, payload.intensityMaxReps)
  store.setExerciseGyms(editTarget.value, payload.gyms)
  store.setExerciseNotes(editTarget.value, payload.notes)
  store.setExerciseBodyweightLoaded(editTarget.value, payload.bodyweightLoaded)
  editTarget.value = null
  // When switching to plate mode, reverse-sync the current weight into
  // plates so the user's entered value is preserved (LIFT-388 review fix).
  if (payload.plateMode && weight.value) {
    syncPlatesFromWeight()
  } else {
    syncPlateWeight()
  }
  logEvent('exercise_edit')
}

function onEditExerciseDelete() {
  const exercise = editTargetExercise.value
  if (!exercise) return
  undoDeleteExercise(exercise)
  editTarget.value = null
}

// ── Tag manager (extracted to TagManagerModal.vue) ─────────────
const tagManagerOpen = ref(false)

function openTagManager() {
  tagManagerOpen.value = true
}

function onRenameTag(oldName: string, newName: string) {
  store.renameTag(oldName, newName)
  logEvent('tag_rename')
}

function confirmDeleteTag(tag: string) {
  // Track which exercises have this tag for undo
  const affectedIds = store.exercises
    .filter(e => (e.tags || []).includes(tag))
    .map(e => e.id)
  const count = affectedIds.length
  store.deleteTag(tag)
  logEvent('tag_delete')
  showUndo(
    `Tag "${tag}" removed from ${count} exercise${count !== 1 ? 's' : ''}`,
    () => {
      // Undo: re-add tag to affected exercises
      affectedIds.forEach(id => {
        const exercise = store.exercises.find(e => e.id === id)
        if (exercise && !exercise.tags.includes(tag)) {
          store.updateExerciseTags(id, [...exercise.tags, tag])
        }
      })
    },
    () => {}
  )
}

// ── Gym manager (#961) ──────────────────────────────────────────
const gymManagerOpen = ref(false)
const gymActions = useGymActions()

function onRenameGym(oldName: string, newName: string) {
  const stored = gymActions.renameGym(oldName, newName)
  // Keep the active filter following its gym across a rename — without this
  // the stale-selection watch would reset it to All Gyms. (Renames from the
  // Settings-hosted manager intentionally take that reset path instead.)
  if (stored && activeGymFilter.value === oldName) {
    activeGymFilter.value = stored
  }
  logEvent('gym_rename')
}


// ── Modal lifecycle: useModal owns the lock + focus trap ────────
//
// Two instances, each contributing at most 1 to useModal's shared
// reference count:
//
//   • logModal       — the log-set sheet: background-scroll lock, focus trap
//                      (`.repMaxModal`), and the swipe-to-dismiss gesture.
//   • childModalLock — the four prop-driven child modals (detail / edit /
//                      tag manager / gym manager). They run their own focus
//                      traps internally but hold no lock of their own, so
//                      this instance takes one on their behalf.
//
// This replaced a hand-rolled `classList.toggle('modal-open', open)` watch.
// A boolean toggle is wrong the moment ANY other surface can hold the lock:
// closing a WorkoutTracker modal while, say, CalendarView's set editor was
// open stripped `modal-open` out from under it, re-enabling background
// scroll beneath a `position: fixed` modal. That is not cosmetic — once the
// iOS keyboard opens, the visual viewport shifts but the still-scrollable
// layout viewport does not, so paint desyncs from hit-testing and taps land
// a row low (#830). Only the reference count in useModal knows when the
// LAST holder has released.
//
// The focus trap deliberately does NOT pass `focusContainer` — that matches
// the behaviour this replaced (`logModalFocus.activate(el)` with no options),
// where the sheet's first focusable is the header history button, or the
// name field in new-exercise mode.
const logModal = useModal({
  selector: '.repMaxModal',
  onOpen: () => {
    // Attach swipe-to-dismiss gesture to the log-set sheet (step 5f).
    // The handle gets touch events so the gesture doesn't compete with
    // native scroll inside the sheet body.
    if (logSheetEl.value && logSheetHandleEl.value) {
      logSwipe.attach(logSheetEl.value, logSheetHandleEl.value)
    }
  },
  onClose: () => { logSwipe.detach() },
})
watch(showModal, (open) => {
  if (open) logModal.open()
  else logModal.close()
})

// The quick-log picker is prop-driven like the four below but runs no focus trap
// of its own, so it takes a full instance (#1380). focusContainer for the reason
// CalendarView gives on the same sheet: its first control is a search field.
const pickerModal = useModal({
  selector: '[aria-labelledby="timeline-picker-title"]',
  focusContainer: true,
  onEscape: () => { timelineLogPicking.value = false },
})
watch(timelineLogPicking, (open) => {
  if (open) pickerModal.open()
  else pickerModal.close()
})

const childModalLock = useModal()
watch(
  () => !!detailExerciseId.value || editTarget.value !== null || tagManagerOpen.value || gymManagerOpen.value,
  (open) => {
    if (open) childModalLock.open()
    else childModalLock.close()
  },
)

// An open sheet follows its exercise when a sync merges duplicates, and closes
// when the exercise or the set it shows is deleted: from the gear on this very
// sheet, in another tab, or on another device. Left open, the log sheet saved to
// nothing, and the detail and edit sheets vanished but kept the background locked.
watch(() => store.exercises, (exercises) => {
  if (detailExerciseId.value) detailExerciseId.value = currentExerciseId(exercises, detailExerciseId.value)
  if (editTarget.value) editTarget.value = currentExerciseId(exercises, editTarget.value)
  if (!showModal.value || !selectedExerciseId.value || selectedExerciseId.value === '__new__') return
  const id = currentExerciseId(exercises, selectedExerciseId.value)
  const setId = editingSet.value?.setId
  const setGone = setId && !exercises.find(e => e.id === id)?.sets.some(s => s.id === setId)
  if (!id || setGone) {
    closeModal()
    return
  }
  selectedExerciseId.value = id
  if (editingSet.value) editingSet.value.exerciseId = id
})

onUnmounted(() => {
  timerCtrl.stopTimer()
  // The scroll lock is released by useModal's own onUnmounted safety net.
})

// openNewExerciseModal is exposed so App.vue's top-bar "+" can open the
// new-exercise modal directly (the primary "add exercise" entry point).
// openTimelineLogModal is exposed for the timeline view's "Log a set" button
// and for unit tests; it opens the exercise picker used to quick-log a set.
defineExpose({ openTimelineLogModal, openNewExerciseModal, timerCtrl })
</script>
