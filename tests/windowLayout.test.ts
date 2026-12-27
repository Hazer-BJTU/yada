import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  chatLayout,
  decisionLayout,
  portraitLayout,
  readPosition,
  rememberPosition,
  type Screen,
  type Rect,
} from '../src/windowLayout.ts'

const main: Screen = {
  scaleFactor: 1.5,
  workArea: { position: { x: 0, y: 0 }, size: { width: 2560, height: 1496 } },
}
const left: Screen = {
  scaleFactor: 1.25,
  workArea: { position: { x: -1920, y: -350 }, size: { width: 1920, height: 1030 } },
}
const screens = [main, left]

test('approvals tile beside the chat or the portrait and avoid obscuring either', () => {
  const chat = { x: 800, y: 180, width: 660, height: 780 }
  const right = decisionLayout(screens, chat, undefined, undefined, 240)!
  assert.equal(right.side, 'right')
  assert.deepEqual(right.bounds, { x: 1475, y: 180, width: 549, height: 360 })
  const pet = { x: 1550, y: 300, width: 234, height: 363 }
  const other = decisionLayout(screens, chat, pet, undefined, 240)!
  assert.equal(other.side, 'left')
  assert.equal(other.bounds.x + other.bounds.width, 785)
  const hidden = decisionLayout(screens, undefined, pet, undefined, 240)!
  assert.equal(hidden.bounds.y + hidden.bounds.height, pet.y + pet.height)
  assert.equal(hidden.bounds.x, pet.x + pet.width + 15)
})

test('approvals use vertical space on narrow displays, then reuse the chat when no side fits', () => {
  const small = [
    { scaleFactor: 1, workArea: { position: { x: 0, y: 28 }, size: { width: 750, height: 700 } } },
  ]
  const chat = { x: 140, y: 28, width: 440, height: 480 }
  assert.deepEqual(decisionLayout(small, chat, undefined, undefined, 700), {
    side: 'below',
    bounds: { x: 140, y: 518, width: 366, height: 210 },
  })
  const low = { ...chat, y: 248 }
  assert.equal(decisionLayout(small, low, undefined, undefined, 250)?.side, 'above')
  assert.equal(decisionLayout(small, { ...chat, y: 130 }, undefined, undefined, 250), undefined)
  assert.equal(
    decisionLayout(small, low, { x: 150, y: 36, width: 120, height: 190 }, undefined, 220),
    undefined,
  )
})

test('detaching, snapping back and unplugging the second monitor respect its DPI and origin', () => {
  const chat = { x: -1250, y: -200, width: 550, height: 700 }
  const leftDock = decisionLayout(screens, chat, undefined, undefined, 1200, 'left')!
  assert.equal(leftDock.side, 'left')
  assert.deepEqual(leftDock.bounds, { x: -1721, y: -200, width: 458, height: 600 })
  const drop = { ...leftDock.bounds, x: -1712, y: -211 }
  assert.deepEqual(decisionLayout(screens, chat, undefined, undefined, 1200, undefined, drop), leftDock)
  assert.equal(
    decisionLayout(screens, chat, undefined, undefined, 1200, undefined, { ...drop, x: -1580 }),
    undefined,
  )
  assert.equal(decisionLayout(screens, undefined, undefined, undefined, 1200, undefined, drop), undefined)
  assert.deepEqual(decisionLayout([main], chat, undefined, drop, 250), {
    side: 'free',
    bounds: { x: 0, y: 0, width: 549, height: 375 },
  })
})

test('the first chat opens on the roomier side without changing the portrait', () => {
  for (const [x, side] of [
    [60, 'right'],
    [2210, 'left'],
  ] as const) {
    const initial = { x, y: 610, width: 234, height: 363 }
    const portrait = portraitLayout(screens, initial, 100).bounds
    const chat = chatLayout(screens, undefined, portrait, 440, 560)
    assert.deepEqual(portrait, initial)
    assert.ok(side === 'right' ? chat.x >= x + portrait.width : chat.x + chat.width <= x)
    assert.equal(chat.y + chat.height, portrait.y + portrait.height)
  }
})

test('saved conversation remains on its own display at its own DPI across toggles and pet moves', () => {
  const chat = { x: -1590, y: -120, width: 550, height: 700 }
  for (const scale of [50, 100, 125, 185, 300]) {
    const { bounds } = portraitLayout(screens, undefined, scale)
    assert.equal(bounds.height, Math.round((42 + scale * 2) * 1.5))
    for (let n = 0; n < 8; n++) {
      assert.deepEqual(chatLayout(screens, chat, { ...bounds, x: n * 28 }, 440, 560), chat)
      assert.deepEqual(portraitLayout(screens, bounds, scale).bounds, bounds)
    }
  }
})

test('repeated odd and even widths retain a fixed foot anchor', () => {
  const original = { x: -1550, y: -124, width: 195, height: 303 }
  let pet = original
  for (let i = 0; i < 10; i++) {
    pet = portraitLayout(screens, pet, 165).bounds
    pet = portraitLayout(screens, pet, 100).bounds
  }
  assert.deepEqual(pet, original)
})

test('both positions remain reachable after monitor removal and resolution changes', () => {
  const small: Screen = {
    scaleFactor: 2,
    workArea: { position: { x: 16, y: 28 }, size: { width: 1280, height: 720 } },
  }
  const previous = { x: -1300, y: -300, width: 400, height: 600 }
  function fits(r: Rect) {
    assert.ok(r.x >= 16 && r.y >= 28)
    assert.ok(r.x + r.width <= 1296 && r.y + r.height <= 748)
  }
  fits(portraitLayout([small], previous, 300).bounds)
  fits(chatLayout([small], previous, undefined, 800, 960))
})

test('position storage, reset and invalid data are isolated by window', () => {
  const values = new Map<string, string>()
  const property = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    value: { getItem: (k: string) => values.get(k), setItem: (k: string, v: string) => values.set(k, v) },
    configurable: true,
  })
  try {
    const pet = { x: 70, y: 85, width: 234, height: 363 }
    const chat = { x: -1480, y: -210, width: 550, height: 700 }
    rememberPosition('portrait', pet, 1)
    rememberPosition('conversation', chat, 1)
    assert.deepEqual(readPosition('portrait', 1), pet)
    assert.deepEqual(readPosition('conversation', 1), chat)
    assert.equal(readPosition('conversation', 2), undefined)
    values.set('desktop.position.portrait', 'invalid-json')
    assert.equal(readPosition('portrait', 1), undefined)
    assert.deepEqual(readPosition('conversation', 1), chat)
  } finally {
    if (property) Object.defineProperty(globalThis, 'localStorage', property)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})
