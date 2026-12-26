<template>
  <svg
    class="prIcon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2.2"
    stroke-linecap="round"
    stroke-linejoin="round"
    :role="label ? 'img' : undefined"
    :aria-label="label"
    :aria-hidden="label ? undefined : 'true'"
  >
    <template v-if="kind === 'pr'">
      <path d="M6 4h12v6a6 6 0 0 1-12 0z" fill="currentColor" fill-opacity="0.25" />
      <path d="M6 6H3v1a4 4 0 0 0 3.5 4M18 6h3v1a4 4 0 0 1-3.5 4M12 16v4M8 20h8" />
    </template>
    <path
      v-else
      d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14 0-5.5 3-7 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.5-2.5 1.5-3.5l1 1Z"
      fill="currentColor"
      fill-opacity="0.25"
    />
  </svg>
</template>

<script setup lang="ts">
/**
 * The one mark for a personal record. It replaces the trophy and flame emoji,
 * which each platform draws in its own colors and which no theme could tint.
 * `label` is for the places where no text beside the icon says "PR"; without
 * one the icon is decorative.
 */
withDefaults(defineProps<{
  kind?: 'pr' | 'rep'
  size?: number
  label?: string
}>(), { kind: 'pr', size: 14, label: undefined })
</script>
