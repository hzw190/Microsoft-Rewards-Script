import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyDesktopRewardsQuest } from '../../dist/rewards/shared/parsers/DesktopRewardsQuestStatus.js'

const parentId = 'WW_pcparent_RewardsApp_weekly_Exclusive_Decw5_2026_punchcard'
const now = new Date('2026-12-29T04:00:00.000Z')
const titles = [
    "You've Already Installed the Desktop Rewards App",
    'Keystone species',
    'Get ready to serve',
    'The art of gardening',
    'Island paradise',
    'The rhythm of Salsa',
    'Discover topiary art',
    "Glockenspiel's charm"
]
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const queries = [
    null,
    'keystone species',
    'badminton',
    'gardening for beginners',
    'bora bora',
    'history of salsa music',
    'topiary facts',
    'glockenspiel musical instrument'
]

function fixture({ unlocked = true, complete = 3 } = {}) {
    const rows = titles.map((title, index) => {
        const done = index < complete
        const action =
            index === 0 || done
                ? null
                : {
                      offerId: `WW_pcchild${index + 1}_urlreward_${weekdays[index - 1]}_RewardsApp_weekly_Exclusive_Decw5_2026_punchcard`,
                      href: `https://www.bing.com/search?q=${encodeURIComponent(queries[index])}&form=ML2Y2H&rnoreward=1`,
                      isLocked: index === 3 ? !unlocked : true,
                      linkText: '10 points'
                  }
        return {
            title,
            complete: done,
            offerIds: action ? [action.offerId] : [],
            days: null,
            description: title,
            actions: action ? [action] : []
        }
    })
    return {
        check: { status: complete === 8 ? 'complete' : 'pending', reason: '' },
        rows,
        title: 'Rewards App weekly Exclusive Quest',
        expiresAt: '2027-01-03T08:00:00.000Z'
    }
}

test('desktop weekly quest accepts current points-only link text and unlocks today task', () => {
    const details = fixture({ unlocked: true })
    details.title = '桌面奖励应用每周专属任务'
    const check = classifyDesktopRewardsQuest(details, parentId, now)
    assert.equal(check.status, 'verified')
    assert.deepEqual(check.progress, { completed: 3, total: 8 })
    assert.equal(check.tasks[3].status, 'due')
    assert.equal(check.tasks[3].evidence, 'serverUnlocked')
    assert.equal(check.tasks[3].searchTerm, 'gardening for beginners')
    assert.equal(check.tasks[4].status, 'future')
    assert.equal(check.tasks[4].evidence, 'weekdaySchedule')
})

test('locked current-day row is scheduled due but not server-unlocked', () => {
    const check = classifyDesktopRewardsQuest(fixture({ unlocked: false }), parentId, now)
    assert.equal(check.status, 'verified')
    assert.equal(check.tasks[3].status, 'due')
    assert.equal(check.tasks[3].evidence, 'weekdaySchedule')
})

test('all complete desktop weekly quest reports complete progress', () => {
    const check = classifyDesktopRewardsQuest(fixture({ complete: 8 }), parentId, now)
    assert.equal(check.status, 'verified')
    assert.deepEqual(check.progress, { completed: 8, total: 8 })
    assert.ok(check.tasks.every(task => task.status === 'complete'))
})
