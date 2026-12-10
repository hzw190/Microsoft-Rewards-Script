const ua = process.env.npm_config_user_agent || ''
if (!ua.startsWith('pnpm/')) {
    console.error('')
    console.error('[package-manager] This project uses pnpm, not npm/yarn/bun.')
    console.error('[package-manager] Run: pnpm install')
    console.error('')
    process.exit(1)
}
