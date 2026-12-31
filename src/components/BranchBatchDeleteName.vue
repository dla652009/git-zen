<script setup lang="ts">
defineProps<{ name: string; alias?: string }>();
</script>

<template>
  <span class="flex min-w-0 flex-1 flex-col justify-center" :title="alias ? `${name}\n${alias}` : name">
    <span class="truncate leading-tight" :class="alias && 'font-medium'">{{ name }}</span>
    <span v-if="alias" class="truncate text-xs leading-tight text-muted-foreground">{{ alias }}</span>
  </span>
</template>
