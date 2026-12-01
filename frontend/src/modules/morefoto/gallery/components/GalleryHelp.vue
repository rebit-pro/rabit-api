<script setup lang="ts">
import type { GallerySnapshot } from '../types';
import BuyerGuideLink from '../../guide/BuyerGuideLink.vue';
import { GalleryCatalogKind } from '../../commerce/gallery-catalog-kind';
defineProps<{ gallery: GallerySnapshot; canAsk?: boolean }>();
const emit = defineEmits<{ ask: [] }>();
const open = defineModel<boolean>({ default: false });
</script>
<template>
  <v-dialog v-model="open" max-width="520" aria-labelledby="gallery-help-title">
    <v-card class="morefoto-app gallery-help-card">
      <div class="gallery-help-card__heading">
        <h2 id="gallery-help-title">Получение и помощь</h2>
        <v-btn icon="mdi-close" variant="text" aria-label="Закрыть помощь" @click="open = false" />
      </div>
      <h3>Как купить</h3>
      <p>В инструкции показано, как выбрать фотографии, добавить их в корзину и оформить заказ.</p>
      <BuyerGuideLink class="gallery-help-card__guide" />
      <h3>Как получить заказ</h3>
      <p>Сохраните ссылку на заказ. По ней можно проверить статус и узнать, как получить фотографии.</p>
      <p v-if="gallery.catalogKind === GalleryCatalogKind.WITH_PRINT">{{ gallery.delivery }}</p>
      <p v-else-if="gallery.catalogKind === GalleryCatalogKind.DIGITAL">Готовые файлы можно скачать на странице заказа.</p>
      <h3>Вопрос по съёмке</h3>
      <template v-if="canAsk">
        <p>Напишите куратору{{ gallery.curator ? ' ' + gallery.curator : '' }}. Ответ появится в этой галерее.</p>
        <p class="mf-muted">Если вопрос о конкретном кадре, укажите его код или имя файла.</p>
        <v-btn color="primary" variant="tonal" prepend-icon="mdi-message-text-outline" data-testid="gallery-help-ask" @click="emit('ask')"
          >Задать вопрос куратору</v-btn
        >
      </template>
      <template v-else>
        <p>
          Напишите ответственному в том чате, где получили ссылку. Он передаст вопрос куратору{{
            gallery.curator ? ' ' + gallery.curator : ''
          }}.
        </p>
        <p class="mf-muted">Укажите группу «{{ gallery.groupName }}» и имя файла или код кадра с карточки фотографии.</p>
      </template>
    </v-card>
  </v-dialog>
</template>
<style scoped>
.gallery-help-card {
  padding: 24px;
  border-radius: 12px !important;
}
.gallery-help-card__heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}
.gallery-help-card__guide {
  align-self: flex-start;
}
.gallery-help-card h2 {
  font-size: 22px;
  line-height: 1.3;
}
.gallery-help-card h3 {
  font-size: 16px;
  margin: 20px 0 8px;
}
.gallery-help-card p {
  font-size: 14px;
  line-height: 1.7;
  margin-bottom: 12px;
}
</style>
