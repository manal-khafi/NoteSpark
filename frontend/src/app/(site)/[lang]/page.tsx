import LandingPage from "../../../site/LandingPage";
import { isLang } from "../../../site/seo";

export default async function Page({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  return isLang(lang) ? <LandingPage lang={lang} /> : null;
}
