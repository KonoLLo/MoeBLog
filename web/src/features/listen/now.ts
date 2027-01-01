import { shallowRef } from 'vue'
import type { ListenSource } from '@shared/media/listen'

export const listeningNow = shallowRef<{source:ListenSource;id:string;batch:number;chapter:string}>()
