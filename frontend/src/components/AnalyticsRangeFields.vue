<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  analyticsPeriods, analyticsRangeError, historyGranularities, isRecentRange, resolveTimeRange, recentDates, recentRangeLimits,
  type AnalyticsRange, type RangeUnit, type RecentRange,
} from '../analytics-query'
import { localDate } from '../format'

const range = defineModel<AnalyticsRange>({ required: true })
const { t } = useI18n()
const recent = computed<RecentRange>(() => range.value.recent ?? { count: 30, unit: 'days' })
const error = computed(() => analyticsRangeError(range.value))
const inputValue = (event: Event) => (event.target as HTMLInputElement).value

function update(changes: Partial<AnalyticsRange>) {
  range.value = { ...range.value, ...changes }
}

function changePeriod(period: AnalyticsRange['period']) {
  if (period === 'custom') update({ period })
  else if (period === 'recent') changeRecent(recent.value)
  else update({ period, ...recentDates(localDate(), { count: period, unit: 'months' }) })
}

function changeRecent(value: RecentRange) {
  const dates = isRecentRange(value) ? resolveTimeRange({...range.value, period:'recent', recent:value}) : {}
  update({ ...dates, period: 'recent', recent: value })
}

function changeCount(event: Event) {
  changeRecent({ ...recent.value, count: (event.target as HTMLInputElement).valueAsNumber })
}

function changeUnit(unit: RangeUnit) {
  changeRecent({ ...recent.value, unit })
}
</script>

<template>
  <fieldset class="query-time">
    <legend>{{ t('analytics.queryTime') }}</legend>
    <div class="query-time-fields">
      <label>{{ t('dashboard.range') }}
        <el-select :model-value="range.period" :aria-label="t('dashboard.range')" @change="changePeriod">
          <el-option v-for="count in analyticsPeriods" :key="count" :value="count" :label="t('dashboard.months', { count })" />
          <el-option value="recent" :label="t('analytics.recentRange')" />
          <el-option value="custom" :label="t('dashboard.custom')" />
        </el-select>
      </label>
      <div v-if="range.period === 'recent'" class="query-duration">
        <label>{{ t('analytics.recentCount') }}
          <input :value="Number.isFinite(recent.count) ? recent.count : ''" type="number" min="1"
            :max="recentRangeLimits[recent.unit]" step="1" required @input="changeCount" />
        </label>
        <label>{{ t('analytics.recentUnit') }}
          <el-select :model-value="recent.unit" :aria-label="t('analytics.recentUnit')" @change="changeUnit">
            <el-option value="days" :label="t('analytics.rangeDays')" />
            <el-option v-for="unit in ['weeks','quarters','years']" :key="unit" :value="unit" :label="t('analytics.'+unit)" />
            <el-option value="months" :label="t('analytics.rangeMonths')" />
          </el-select>
        </label>
      </div>
      <label>{{ t('analytics.startDate') }}
        <input :value="range.start" type="date" :max="range.day || localDate()" required
          @input="update({ start: inputValue($event), period: 'custom' })" />
      </label>
      <label>{{ t('analytics.endDate') }}
        <input :value="range.day" type="date" :min="range.start" :max="localDate()" required
          @input="update({ day: inputValue($event), period: 'custom' })" />
      </label>
      <label>{{ t('analytics.granularity') }}
        <el-select :model-value="range.granularity" :aria-label="t('analytics.granularity')"
          @change="update({ granularity: $event })">
          <el-option v-for="granularity in historyGranularities" :key="granularity"
            :value="granularity" :label="t(`analytics.granularity_${granularity}`)" />
        </el-select>
      </label>
    </div>
    <p v-if="error" class="notice error query-date-error" role="alert">{{ t(error.key, error.params) }}</p>
  </fieldset>
</template>

<style scoped>
.query-time { min-inline-size: 0; margin: 0; padding: 0; border: 0; }
.query-time legend { margin-bottom: 6px; padding: 0; font-weight: 680; }
.query-time-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 145px), 1fr)); gap: 12px; }
.query-time-fields label { min-width: 0; }
.query-duration { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; }
.query-date-error { margin: 10px 0 0; }
</style>
