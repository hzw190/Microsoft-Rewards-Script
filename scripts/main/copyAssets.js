import logging from '../lib/logging.cjs'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const source = path.join(root, 'src', 'data')
if (!fs.existsSync(source)) throw new Error(`Required build assets are missing: ${source}`)
fs.cpSync(source, path.join(root, 'dist', 'data'), { recursive: true })
logging.logMessage('BUILD', 'info', 'Copied data -> dist/data/')
