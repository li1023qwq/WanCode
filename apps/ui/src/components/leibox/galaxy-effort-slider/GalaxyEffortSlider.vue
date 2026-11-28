<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch } from "vue";
import { mountGalaxyEffortSlider, type GalaxyEffortSliderOptions } from "./GalaxyEffortSliderEngine.js";
import type { MotionController } from "./motion-runtime";
const props = defineProps<{ options?: GalaxyEffortSliderOptions }>();
const host = ref<HTMLDivElement | null>(null);
let controller: MotionController | undefined;
onMounted(() => { controller = mountGalaxyEffortSlider(host.value!, props.options); });
watch(() => props.options, value => controller?.update(value ?? {}), { deep: true });
onBeforeUnmount(() => controller?.destroy());
</script>

<template><div ref="host" data-motion-component="galaxy-effort-slider" /></template>
