import { MosaicBand } from "@/site/Mosaic.tsx";
import { pageMeta } from "@/site/meta.ts";
import { Desk } from "@/site/desk/Desk.tsx";
import { Hinge } from "@/site/shell/Hinge.tsx";
import "@/site/desk/desk.css";

export const metadata = pageMeta({
  title: "Desk",
  path: "/desk",
  description:
    "Load a synthetic lender file, pull the plug halfway, pick up where it stopped, settle a column, fix a held row and watch rows and money add up.",
});

export default function DeskPage() {
  return (
    <div className="desk-page">
      <div className="desk-band">
        <MosaicBand rows={5} seed={3} />
        <div className="desk-intro card">
          <Hinge as="h1" text="The desk" />
          <p>
            Load a lender&apos;s file and watch every row get counted. Pull the plug halfway, then pick up where it stopped. Everything here is synthetic. Uploads are kept for 24 hours in
            your own private workspace; please do not upload real customer data.
          </p>
        </div>
      </div>
      <div className="desk-work">
        <Desk />
      </div>
    </div>
  );
}
