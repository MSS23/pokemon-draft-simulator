import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SpreadConverter } from '@/components/prep/build/SpreadConverter'

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const enter = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } })

describe('EV and SP converter', () => {
  it('converts Showdown EVs into a Champions build only when applied', () => {
    const onApply = vi.fn()
    render(<SpreadConverter initial={{}} unit="sp" formatUnit="sp" onApply={onApply} />)
    click(/converter/)
    click('EVs → SP')
    enter('Convert HP EVs', '4')
    enter('Convert Atk EVs', '252')
    enter('Convert Spe EVs', '252')
    expect(screen.getByText('65/66 SP')).toBeVisible()
    expect(screen.getByText('SPs: 1 HP / 32 Atk / 32 Spe')).toBeVisible()
    expect(onApply).not.toHaveBeenCalled()
    click('Apply SP')
    expect(onApply).toHaveBeenCalledWith({ hp: 1, atk: 32, spe: 32 }, 'sp')
  })

  it('requires an edit when the matching EVs exceed 510', () => {
    const onApply = vi.fn()
    render(<SpreadConverter initial={{ hp: 2, atk: 32, spe: 32 }} unit="sp" onApply={onApply} />)
    click(/converter/)
    expect(screen.getByText(/516 EVs used/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Apply EVs' })).toBeDisabled()
    enter('Convert HP SP', '1')
    click('Apply EVs')
    expect(onApply).toHaveBeenCalledWith({ hp: 4, atk: 252, spe: 252 }, 'ev')
  })

  it('keeps the source editable and blocks invalid per-stat and total values', () => {
    render(<SpreadConverter initial={{}} unit="ev" formatUnit="ev" onApply={vi.fn()} />)
    click(/converter/)
    click('SP → EVs')
    enter('Convert Atk SP', '33')
    expect(screen.getByText(/most per stat is 32/)).toBeVisible()
    enter('Convert Atk SP', '32')
    enter('Convert Spe SP', '32')
    enter('Convert HP SP', '3')
    expect(screen.getByText(/67 SP used/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Apply EVs' })).toBeDisabled()
    click('Clear')
    expect(screen.getByText('0/66 SP')).toBeVisible()
  })
})
