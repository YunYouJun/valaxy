import { templateAddons } from './addons'
import { templateBlogs } from './blogs'
import { templateConfig } from './config'
import { templateCssI18n } from './css-i18n'
import { templateLocales } from './locales'
import { templateStyles } from './styles'

export const templates = [
  templateAddons,
  templateConfig,
  templateCssI18n,
  templateLocales,
  templateStyles,

  ...templateBlogs,
]
