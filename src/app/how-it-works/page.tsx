import { Mosaic } from "@/site/Mosaic.tsx";
import { Hinge } from "@/site/shell/Hinge.tsx";

export default function Page() {
  return (
    <>
      <Mosaic />
      <section style={{ padding: "120px 16px 40px", maxWidth: 1240, margin: "0 auto" }}>
        <div className="card" style={{ padding: 32 }}>
          <Hinge as="h1" text="How it works" />
          <p>Placeholder for /how-it-works.</p>
          <div style={{ height: 900 }} />
        </div>
      </section>
    </>
  );
}
