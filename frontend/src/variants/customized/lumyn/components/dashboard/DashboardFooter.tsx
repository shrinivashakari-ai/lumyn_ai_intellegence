import lumynFooterLogo from "../../assets/lumyn-footer-logo.png"
import lutronLogo from "../../assets/lutron-logo.png"

export function DashboardFooter() {
  return (
    <footer className="dashboard-footer">
      <div className="dashboard-footer__brand">
        <span className="dashboard-footer__tagline">Light. Data. Decisions.</span>
      </div>

      <div className="dashboard-footer__powered">
        <img src={lumynFooterLogo} alt="Lumyn" className="dashboard-footer__lumyn-brand" />
        <span className="dashboard-footer__label">Communicating with</span>
        <img src={lutronLogo} alt="Lutron" className="dashboard-footer__logo" />
      </div>
    </footer>
  )
}
