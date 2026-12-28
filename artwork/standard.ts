/// <reference types="vite/client" />
import { bundled } from './pack'
import standard from './default/character.json'

const images = import.meta.glob<string>('./default/*.{png,webp}', { eager: true, import: 'default' })
export const portraits = [bundled(standard, images)]
