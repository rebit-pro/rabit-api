<script setup lang="ts">
import { onScopeDispose, shallowRef } from 'vue';
import { apiProblem, liveOrdersApi } from '../../orders/live/api';
import { staffBuyerLinkError } from '../../orders/live/rules';

const props = defineProps<{ orderId: string }>();
const request = new AbortController();
const copying = shallowRef(false);
const outcome = shallowRef<{ kind: 'copied' } | { kind: 'manual'; url: string } | { kind: 'error'; message: string } | null>(null);

onScopeDispose(() => request.abort());

async function copy(): Promise<void> {
  if (copying.value) return;
  copying.value = true;
  outcome.value = null;
  try {
    const { url } = await liveOrdersApi.buyerLink(props.orderId, request.signal);
    if (request.signal.aborted) return;
    const link = new URL(url, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(link);
      outcome.value = { kind: 'copied' };
    } catch {
      outcome.value = { kind: 'manual', url: link };
    }
  } catch (cause) {
    if (!request.signal.aborted)
      outcome.value = {
        kind: 'error',
        message: staffBuyerLinkError(apiProblem(cause))
      };
  } finally {
    copying.value = false;
  }
}
</script>

<template>
  <div>
    <v-btn variant="outlined" density="compact" prepend-icon="mdi-content-copy" :loading="copying" @click="copy">
      Скопировать ссылку
    </v-btn>
    <p v-if="outcome?.kind === 'copied'" class="mf-muted mt-2" role="status">Ссылка скопирована. Отправьте её покупателю лично.</p>
    <template v-else-if="outcome?.kind === 'manual'">
      <p class="mf-muted mt-2" role="status">Скопируйте ссылку вручную и отправьте её покупателю лично.</p>
      <v-text-field
        class="mt-2"
        label="Ссылка для покупателя"
        :model-value="outcome.url"
        variant="outlined"
        density="compact"
        readonly
        hide-details
      />
    </template>
    <p v-else-if="outcome?.kind === 'error'" class="mt-2 text-error" role="alert">
      {{ outcome.message }}
    </p>
  </div>
</template>
