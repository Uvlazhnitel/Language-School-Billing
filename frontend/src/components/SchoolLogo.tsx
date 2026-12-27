import wordmark from "../assets/images/artlab-wordmark.png";

export function SchoolLogo({ className }: { className: string }) {
  return <img className={className} src={wordmark} alt="ARTLAB" width={420} height={99} />;
}
