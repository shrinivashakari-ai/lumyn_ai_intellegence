import { ArrowRight, Sparkles } from "lucide-react"
import { useNavigate } from "react-router-dom"

export function IntelligenceSettingsPanel() {
  const navigate = useNavigate()

  return (
    <section className="settings-about">
      <div className="settings-about__card">
        <div className="settings-about__intro">
          <h2 className="settings-about__title">AI Intelligence</h2>
          <p className="settings-about__description">
            Ask authorized, data-backed questions about utilization, forecasts, areas, and alerts.
          </p>
        </div>
        <button
          type="button"
          className="settings-about__save"
          onClick={() => navigate("/intelligence")}
        >
          <Sparkles size={16} aria-hidden="true" />
          Open Intelligence
          <ArrowRight size={16} aria-hidden="true" />
        </button>
      </div>
    </section>
  )
}
