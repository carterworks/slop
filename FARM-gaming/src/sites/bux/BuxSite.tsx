import "@fontsource/anton/400.css"
import "@fontsource/comic-neue/400.css"
import "@fontsource/comic-neue/700.css"
import { Route, Routes } from "react-router"
import { BuxFrame } from "./BuxFrame.tsx"
import { CashoutPage } from "./CashoutPage.tsx"
import { GamesPage } from "./GamesPage.tsx"
import { HomePage } from "./HomePage.tsx"
import { PlayPage } from "./PlayPage.tsx"
import { VerifyPage } from "./VerifyPage.tsx"

export default function BuxSite() {
  return (
    <BuxFrame>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/games" element={<GamesPage />} />
        <Route path="/play/:game" element={<PlayPage />} />
        <Route path="/cashout" element={<CashoutPage />} />
        <Route path="/verify" element={<VerifyPage />} />
        <Route path="*" element={<HomePage />} />
      </Routes>
    </BuxFrame>
  )
}
