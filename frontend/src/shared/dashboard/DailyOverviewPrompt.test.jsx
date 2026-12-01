import { fireEvent, render, screen } from '@testing-library/react'
import DailyOverviewPrompt from './DailyOverviewPrompt'

describe('DailyOverviewPrompt', () => {
  beforeEach(() => {
    localStorage.clear()
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('shows and dismisses the morning overview once per day', () => {
    jest.setSystemTime(new Date(2026, 10, 3, 9))
    const data = {
      alerts: { total: 4 },
      energy: { consumption_kw: 5.2 },
      space_utilization: { occupied_count: 58, occupied_percent: 48 },
    }

    const { rerender } = render(<DailyOverviewPrompt data={data} loading={false} />)

    expect(screen.getByRole('dialog')).toHaveTextContent('Good morning')
    expect(screen.getByRole('dialog')).toHaveTextContent('System health')
    expect(screen.getByRole('dialog')).toHaveTextContent('Tentative occupancy')
    expect(screen.getByRole('dialog')).toHaveTextContent('Expected power demand')
    expect(screen.getByRole('dialog')).toHaveTextContent('5.2 kW')
    fireEvent.click(screen.getByRole('button', { name: 'Close daily overview' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    rerender(<DailyOverviewPrompt data={data} loading={false} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows good night with today alerts and actual occupancy in the evening', () => {
    jest.setSystemTime(new Date(2026, 10, 3, 18))
    const data = {
      alerts: {
        total: 2,
        top_5: [
          { title: 'Device Not Responding', location: 'LMS DB', time: '03-11-2026 10:30' },
          { title: 'Old alert', location: 'Lobby', time: '26-09-2026 12:45' },
        ],
      },
      space_utilization: { occupied_count: 12, occupied_percent: 30 },
    }

    render(<DailyOverviewPrompt data={data} loading={false} />)

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('Good night')
    expect(dialog).toHaveTextContent('Actual occupancy')
    expect(dialog).toHaveTextContent('12 occupied areas')
    expect(dialog).toHaveTextContent('Building utilization')
    expect(dialog).toHaveTextContent('Device Not Responding')
    expect(dialog).not.toHaveTextContent('Old alert')
  })

  it('shows loading state in the evening', () => {
    jest.setSystemTime(new Date(2026, 10, 3, 18))

    render(<DailyOverviewPrompt data={null} loading />)

    expect(screen.getByRole('dialog')).toHaveTextContent('Good night')
    expect(screen.getByRole('dialog')).toHaveTextContent('Loading…')
  })
})
