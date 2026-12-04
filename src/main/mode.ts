/** Demo mode: started with `npm run demo`, or the installed app with --demo. Uses its own separate sample database. */
export const IS_DEMO = process.env['CANTEEN_DEMO'] === '1' || process.argv.includes('--demo')
