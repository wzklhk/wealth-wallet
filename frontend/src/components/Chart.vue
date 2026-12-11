<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { init, use, type EChartsCoreOption, type EChartsType } from 'echarts/core'
import { BarChart, LineChart, PieChart, TreemapChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

use([BarChart, LineChart, PieChart, TreemapChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])
const props = defineProps<{ option: EChartsCoreOption; label: string; transitionKey?: string }>()
const target = ref<HTMLElement>()
let instance: EChartsType | undefined
let observer: ResizeObserver | undefined
let previousFrame: HTMLCanvasElement | undefined
onMounted(() => {
  if (!target.value) return
  instance = init(target.value, undefined, { renderer: 'canvas' })
  instance.setOption(props.option)
  observer = new ResizeObserver(() => instance?.resize())
  observer.observe(target.value)
})
watch([() => props.option, () => props.transitionKey], ([option, key], [, oldKey]) => {
  const chart = instance
  const host = target.value
  if (!chart || !host) return

  const rangeChanged = key !== undefined && oldKey !== undefined && key !== oldKey
  const frame = rangeChanged && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? chart.renderToCanvas()
    : undefined
  if (previousFrame) {
    // Continue from the visible blend if another range arrives before the fade finishes.
    const context = frame?.getContext('2d')
    if (frame && context) {
      context.save()
      context.globalAlpha = Number(getComputedStyle(previousFrame).opacity)
      context.drawImage(previousFrame, 0, 0, frame.width, frame.height)
      context.restore()
    }
    previousFrame.remove()
    previousFrame = undefined
  }

  chart.setOption(rangeChanged ? { ...option, animation: false } : option, true)
  if (!frame) return

  frame.className = 'chart-previous-frame'
  frame.setAttribute('aria-hidden', 'true')
  host.append(frame)
  previousFrame = frame
  const fade = frame.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: 'ease-in-out' })
  fade.onfinish = () => {
    frame.remove()
    if (previousFrame === frame) previousFrame = undefined
  }
})
onBeforeUnmount(() => { observer?.disconnect(); instance?.dispose() })
</script>

<template><div ref="target" class="chart" role="img" :aria-label="label"></div></template>

<style scoped>
.chart { position: relative; }
.chart :deep(.chart-previous-frame) {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
</style>
