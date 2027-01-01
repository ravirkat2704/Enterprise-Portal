import test from 'node:test'
import assert from 'node:assert/strict'
import { courseEndDate, courseProgress, courseToday } from '../src/utils/courseDates.js'

test('course end uses calendar months and an inclusive last day', () => {
  assert.equal(courseEndDate('2027-01-01', 2), '2027-02-28')
  assert.equal(courseEndDate('2028-01-01', 2), '2028-02-29')
  assert.equal(courseEndDate('2026-12-15', 3), '2027-03-14')
  assert.equal(courseEndDate('2027-01-31', 1), '2027-02-27')
})

test('progress includes today in days left and clamps outside the course', () => {
  assert.deepEqual(courseProgress('2027-01-01', '2027-02-28', '2027-01-10'), {
    totalDays: 59, daysLeft: 50, progressPercent: 15, status: 'active',
  })
  assert.equal(courseProgress('2027-01-01', '2027-02-28', '2026-12-31').daysLeft, 59)
  assert.equal(courseProgress('2027-01-01', '2027-02-28', '2026-12-31').status, 'upcoming')
  assert.equal(courseProgress('2027-01-01', '2027-02-28', '2027-03-01').progressPercent, 100)
  assert.equal(courseProgress('2027-01-01', '2027-02-28', '2027-03-01').daysLeft, 0)
})

test('course dates use the organization time zone', () => {
  assert.equal(courseToday('Asia/Kolkata', new Date('2027-01-01T21:00:00Z')), '2027-01-02')
})

test('a December registration remains the start across a January login', () => {
  const start = courseToday('Asia/Kolkata', new Date('2026-12-17T06:00:00Z'))
  const end = courseEndDate(start, 2)
  assert.equal(start, '2026-12-17')
  assert.equal(end, '2027-02-16')
  assert.deepEqual(courseProgress(start, end, '2027-01-10'), {
    totalDays: 62, daysLeft: 38, progressPercent: 39, status: 'active',
  })
})
