<template>
  <g>
    <defs>
      <linearGradient :id="id" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" class="wtGAreaTop" />
        <stop offset="1" class="wtGAreaBottom" />
      </linearGradient>
    </defs>
    <polygon :points="points" class="wtGArea" :fill="`url(#${id})`" />
  </g>
</template>

<script setup lang="ts">
import { useId } from 'vue'

/** The fading fill under a chart line, shared by the exercise and weight charts. */
defineProps<{ points: string }>()

/* Two charts can be mounted at once (the tabs are kept alive), and an SVG
   gradient is looked up by document-wide id. */
const id = `chart-area-${useId()}`
</script>
