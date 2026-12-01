<script setup lang="ts">
import { isMockApiEnabled } from '@/mocks/config';
import { computed, shallowRef } from 'vue';
import { useRoute } from 'vue-router';
import CartEntry from '../../commerce/components/CartEntry.vue';
import CartBar from '../../commerce/components/CartBar.vue';
import { GalleryCatalogKind } from '../../commerce/gallery-catalog-kind';
import { useGallery } from '../composables/useGallery';
import GalleryHeader from './GalleryHeader.vue';
import { formatMoment } from '../../orders/formatters';
import MfLogo from '@/components/brand/MfLogo.vue';
import GalleryGrid from './GalleryGrid.vue';
import PhotoViewer from './PhotoViewer.vue';
import GalleryHelp from './GalleryHelp.vue';
import GalleryQuestionDialog from './GalleryQuestionDialog.vue';
import { questionsApi } from '../../support/api';
import { useGalleryQuestion } from '../../support/composables/useGalleryQuestion';
const { gallery, loading, error, unavailable, reload, photos, activePhoto, activeIndex, missingPhoto, openPhoto, closePhoto, stepPhoto } =
  useGallery();
const route = useRoute();
const helpOpen = shallowRef(false);
const questionOpen = shallowRef(false);
const token = computed(() => String(route.params.token));
const parentGallery = computed(() => {
  const current = token.value;
  const saved = window.history.state?.shootGallery;
  const storageKey = 'morefoto:shoot-gallery:' + current;
  try {
    if (typeof saved === 'string' && /^\/g\/s\/[a-f0-9]{32}$/.test(saved)) {
      sessionStorage.setItem(storageKey, saved);
      return saved;
    }
    if (window.history.state?.back?.startsWith('/g/' + current + '/cart') || window.history.state?.back?.startsWith('/orders/')) {
      const previous = sessionStorage.getItem(storageKey) ?? '';
      if (/^\/g\/s\/[a-f0-9]{32}$/.test(previous)) return previous;
    }
  } catch {
    return typeof saved === 'string' && /^\/g\/s\/[a-f0-9]{32}$/.test(saved) ? saved : '';
  }
  return '';
});
const questionToken = computed(() => gallery.value?.token ?? token.value);
// Demo mode has no server conversation: the curator channel exists only against the real API.
const questions = isMockApiEnabled ? null : useGalleryQuestion(questionToken, questionOpen, questionsApi);

function askCurator(): void {
  helpOpen.value = false;
  questionOpen.value = true;
}
</script>

<template>
  <a href="#gallery-content" class="mf-skip">К фотографиям</a>
  <div class="gallery-shell">
    <header class="gallery-topbar">
      <MfLogo :size="24" mono class="gallery-brand" />
      <span class="gallery-topbar__caption">Фотографии ваших детей</span>
      <CartEntry
        v-if="gallery && gallery.state !== 'preparing' && gallery.state !== 'scheduled'"
        :gallery="gallery"
        :token="String(route.params.token)"
      />
      <v-btn
        v-if="gallery && questions"
        class="gallery-question-top"
        :aria-label="questions.unread.value ? 'Вопрос куратору, новый ответ' : 'Вопрос куратору'"
        variant="tonal"
        color="primary"
        prepend-icon="mdi-message-text-outline"
        data-testid="gallery-question-open"
        @click="askCurator"
      >
        <span class="gallery-question-top__label">Вопрос куратору</span>
        <v-badge
          v-if="questions.unread.value"
          dot
          color="error"
          inline
          class="gallery-question-top__badge"
          data-testid="gallery-question-unread"
        />
      </v-btn>
      <v-btn
        v-if="gallery"
        class="gallery-help-top"
        aria-label="Помощь"
        variant="text"
        color="primary"
        prepend-icon="mdi-help-circle-outline"
        @click="helpOpen = true"
        >Помощь</v-btn
      >
    </header>
    <p v-if="isMockApiEnabled" class="gallery-demo">Тестовая галерея · Названия и даты условные</p>
    <main id="gallery-content" class="gallery-main">
      <RouterLink v-if="parentGallery" :to="parentGallery" class="d-inline-block mb-4">К группам</RouterLink>
      <div v-if="loading" role="status" aria-label="Загрузка галереи" class="gallery-loading">
        <v-skeleton-loader type="heading, paragraph" />
        <div class="gallery-loading__grid">
          <v-skeleton-loader v-for="index in 4" :key="index" type="image, text" />
        </div>
      </div>
      <section v-else-if="unavailable" class="mf-panel gallery-empty" data-testid="gallery-unavailable">
        <v-icon icon="mdi-link-off" size="40" color="primary" />
        <h1>Ссылка недействительна</h1>
        <p class="mf-muted">Проверьте, что скопировали её целиком, или попросите новую ссылку у ответственного группы.</p>
      </section>
      <v-alert v-else-if="error" type="error" variant="tonal" class="my-8" data-testid="gallery-error">
        {{ error }}
        <v-btn variant="text" @click="reload">Повторить загрузку</v-btn>
      </v-alert>
      <template v-else-if="gallery">
        <GalleryHeader :gallery="gallery" @help="helpOpen = true" />
        <v-alert v-if="gallery.audience === 'staff'" type="info" variant="tonal" class="mb-6" data-testid="staff-gallery">
          Подборка сотрудников. Для разрешённых товаров действует скидка 50%. Льгота определяется этой подборкой.
        </v-alert>
        <v-alert v-if="gallery.updating" type="warning" variant="tonal" class="mb-6" data-testid="gallery-updating">
          Фотографии группы обновляются, покупка временно приостановлена. Посмотреть кадры можно уже сейчас.
        </v-alert>
        <v-alert
          v-if="gallery.state === 'digital' && gallery.catalogKind === GalleryCatalogKind.WITH_PRINT"
          type="info"
          variant="tonal"
          class="mb-6"
          data-testid="gallery-digital-only"
        >
          Приём заказов на печать завершён. Электронные фотографии можно купить до
          {{ gallery.digitalSalesUntil ? formatMoment(gallery.digitalSalesUntil) : 'окончания приёма' }}
          мск.
        </v-alert>
        <v-alert v-if="gallery.state === 'closed'" type="info" variant="tonal" class="mb-6">
          Приём заказов завершён. Фотографии можно посмотреть; новые заказы сейчас не принимаются.
        </v-alert>
        <section v-if="gallery.state === 'scheduled'" class="mf-panel gallery-empty" data-testid="gallery-scheduled">
          <v-icon icon="mdi-calendar-clock-outline" size="40" color="primary" />
          <h2>Галерея откроется по расписанию</h2>
          <p class="mf-muted">
            Открытие
            {{ gallery.scheduledOpenAt ? formatMoment(gallery.scheduledOpenAt) : 'скоро' }}. Сохраните эту ссылку: после открытия фотографии
            и покупка появятся здесь автоматически.
          </p>
        </section>
        <section v-else-if="gallery.state === 'preparing'" class="mf-panel gallery-empty">
          <v-icon icon="mdi-timer-sand" size="40" color="primary" />
          <h2>Фотографии ещё готовятся</h2>
          <p class="mf-muted">
            Фотограф готовит и проверяет снимки. Сохраните эту ссылку: фотографии появятся по ней же, новую ссылку просить не нужно.
            Ответственный группы сообщит, когда галерея откроется.
          </p>
        </section>
        <section v-else-if="!photos.length" class="mf-panel gallery-empty">
          <v-icon icon="mdi-image-multiple-outline" size="40" color="primary" />
          <h2>В подборке пока нет фотографий</h2>
          <p class="mf-muted">Проверьте ссылку позже или обратитесь к ответственному группы.</p>
        </section>
        <template v-else>
          <p class="gallery-count" role="status" aria-live="polite" data-testid="gallery-count">Кадров: {{ photos.length }}</p>
          <v-alert v-if="missingPhoto" type="info" variant="tonal" class="mb-6">
            Кадр не найден в этой подборке.
            <v-btn variant="text" @click="closePhoto">Вернуться к фотографиям</v-btn>
          </v-alert>
          <GalleryGrid :photos="photos" @open="openPhoto" />
        </template>
        <PhotoViewer
          :photo="activePhoto"
          :index="activeIndex"
          :total="photos.length"
          :context="gallery.groupName"
          :gallery="gallery"
          :token="String(route.params.token)"
          @close="closePhoto"
          @step="stepPhoto"
        />
        <GalleryHelp v-model="helpOpen" :gallery="gallery" :can-ask="questions !== null" @ask="askCurator" />
        <GalleryQuestionDialog
          v-if="questions"
          :key="token"
          v-model="questionOpen"
          v-model:name="questions.name.value"
          :gallery="gallery"
          :messages="questions.question.value?.messages ?? []"
          :loading="questions.loading.value"
          :load-error="questions.loadError.value"
          :sending="questions.sending.value"
          :send-error="questions.sendError.value"
          :needs-name="questions.needsName.value"
          :pending="questions.pending.value"
          :submit="questions.send"
          @reload="questions.reload()"
        />
        <CartBar v-if="gallery.state !== 'preparing' && gallery.state !== 'scheduled'" :gallery="gallery" :token="token" />
      </template>
    </main>
  </div>
</template>

<style scoped>
.gallery-shell {
  min-height: 100svh;
  background: var(--mf-color-bg);
}
.gallery-topbar {
  display: flex;
  align-items: center;
  gap: 24px;
  max-width: 1320px;
  padding: 20px 40px;
  margin: auto;
}
.gallery-brand {
  flex: 0 0 auto;
}
.gallery-question-top__badge {
  margin-left: 6px;
}
.gallery-topbar__caption {
  font-size: 13px;
  color: var(--mf-color-text-secondary);
  margin-left: auto;
}
.gallery-demo {
  border-block: 1px solid var(--mf-color-border);
  background: var(--mf-color-selected);
  text-align: center;
  color: var(--mf-color-text-secondary);
  padding: 10px 20px;
  font-size: 12px;
  line-height: 1.6;
}
.gallery-main {
  max-width: 1320px;
  margin: auto;
  padding: 0 40px 64px;
  min-height: 65svh;
}
.gallery-empty {
  padding: 56px 24px;
  display: grid;
  justify-items: center;
  gap: 16px;
  text-align: center;
}
.gallery-count {
  padding-block: var(--mf-space-4);
  color: var(--mf-color-text-secondary);
  font-size: var(--mf-text-sm);
}
.gallery-empty h1 {
  font-size: 28px;
  line-height: 1.3;
}
.gallery-empty h2 {
  font-size: 23px;
  line-height: 1.3;
}
.gallery-empty p {
  max-width: 520px;
}
.gallery-loading {
  padding-top: 48px;
}
.gallery-loading__grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 20px;
  margin-top: 24px;
}
@media (max-width: 767px) {
  .gallery-brand {
    font-size: 20px;
  }
  .gallery-topbar {
    gap: 8px !important;
  }
  .gallery-question-top,
  .gallery-help-top {
    min-width: 44px;
    width: 44px;
    padding: 0 !important;
  }
  .gallery-help-top :deep(.v-btn__content),
  .gallery-question-top__label {
    font-size: 0;
  }
  .gallery-question-top :deep(.v-btn__prepend),
  .gallery-help-top :deep(.v-btn__prepend) {
    margin: 0;
  }
  .gallery-question-top__badge {
    position: absolute;
    top: 6px;
    right: 6px;
    margin: 0;
  }

  .gallery-topbar {
    padding: 14px 16px;
    gap: 12px;
    justify-content: space-between;
  }
  .gallery-topbar__caption {
    display: none;
  }
  .gallery-main {
    padding: 0 16px 40px;
  }
  .gallery-demo {
    text-align: left;
    padding: 10px 16px;
  }
  .gallery-loading__grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .gallery-empty {
    padding: 40px 20px;
  }
}
</style>
