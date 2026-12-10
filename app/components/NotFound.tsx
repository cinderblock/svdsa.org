import { Link } from "react-router";

/** The not-found page's body: an unknown path, or a draft that isn't served. */
export function NotFound() {
  return (
    <main id="main" className="container section text-center">
      <p className="kicker" style={{ color: "var(--red)" }}>
        404
      </p>
      <h1>Page not found</h1>
      <p className="muted">
        That page doesn't exist or has moved. It may have lived on the old site.
      </p>
      <p>
        <Link className="btn btn-primary" to="/">
          Back home
        </Link>
      </p>
    </main>
  );
}
