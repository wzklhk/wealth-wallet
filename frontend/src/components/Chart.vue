<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { init, use, type EChartsCoreOption, type EChartsType } from 'echarts/core'
import { BarChart, LineChart, PieChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

use([BarChart, LineChart, PieChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])
const props = defineProps<{ option: EChartsCoreOption; label: string }>()
const target = ref<HTMLElement>()
let instance: EChartsType | undefined
let observer: ResizeObserver | undefined
onMounted(() => {
  if (!target.value) return
  instance = init(target.value, undefined, { renderer: 'canvas' })
  instance.setOption(props.option)
  observer = new ResizeObserver(() => instance?.resize())
  observer.observe(target.value)
})
watch(() => props.option, option => instance?.setOption(option, true))
onBeforeUnmount(() => { observer?.disconnect(); instance?.dispose() })
</script>

<template><div ref="target" class="chart" role="img" :aria-label="label"></div></template>
