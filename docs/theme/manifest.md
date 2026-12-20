# The manifest

`theme.json` is what makes a directory a theme:

```json
{
  "name": "Default",
  "kind": "site",
  "description": "One line about the theme.",
  "colorScheme": "light dark",
  "themeColor": { "light": "#fffff8", "dark": "#171412" },
  "schemes": [
    {
      "name": "paper",
      "label": "Paper",
      "themeColor": { "light": "#fffff8", "dark": "#171412" }
    },
    {
      "name": "slate",
      "label": "Slate",
      "themeColor": { "light": "#f4f7fb", "dark": "#12161c" }
    }
  ],
  "fonts": {
    "heading": { "label": "Headings", "fallback": "Georgia, serif" },
    "body": { "label": "Body text", "fallback": "Georgia, serif" }
  }
}
```

| Field         | Value                                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`        | The name a person sees.                                                                                                                          |
| `kind`        | `site`. It is the only kind. The field exists so that a later version can add another kind without changing the format.                          |
| `description` | Optional.                                                                                                                                        |
| `colorScheme` | One of `normal`, `light`, `dark`, `light dark`, `dark light` or `only light`, preferred scheme first.                                            |
| `themeColor`  | The colour of the browser around the page, one per scheme, as a three- or six-digit hex colour with no alpha. Make it the page's own background. |
| `schemes`     | Optional. The colour schemes the theme's stylesheet draws, default first. See [Colour schemes](#colour-schemes).                                 |
| `fonts`       | Optional. The font roles the theme's stylesheet reads, by role. See [Font roles](#font-roles).                                                   |

The directory name is the theme's id. A directory is not a theme if its
manifest is missing or unreadable, or if the manifest names a kind this CMS
does not have.

The head declares `colorScheme` and `themeColor` before the stylesheet loads
(see [The head](page-shell.md#the-head)). The CMS ignores a value outside the
allowed ones, and a value that a theme leaves out. Each ignored value falls
back to the default theme's value, the same way a missing template does.

## Colour schemes

`schemes` lists the colour schemes a site can choose between without writing a
theme. Each entry has these fields:

| Field        | Value                                                                                                                   |
| ------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `name`       | The value the page prints as `data-scheme` on `<html>`. Lower-case letters, digits and hyphens, starting with a letter. |
| `label`      | Optional. The name a person sees. Defaults to `name`.                                                                   |
| `themeColor` | Optional. The browser colour for this scheme, as `{ "light", "dark" }`. A value left out is the top-level one.          |

The first entry is the default. **Appearance > Look** lists the entries in this
order, by `label`. The CMS drops an entry that is not an object,
has no usable `name`, or repeats an earlier name. It keeps the rest.

The stylesheet must draw every scheme the manifest names. See
[Colours](page-shell.md#colours) for the selectors and the tokens.

A theme with no `schemes` loads as before. A site theme with no `schemes` that
ships no `static/style.css` of its own keeps the packaged stylesheet, so it
offers the packaged theme's schemes. A site theme with no `schemes` that ships
its own `static/style.css` offers none.

The packaged theme declares `paper`, `slate`, `forest`, `plum`, `ocean` and
`ink`. Paper is the default.

## Font roles

`fonts` names the places a site can set a font without writing a theme
(decision-61). It is an object keyed by role. Each value has these fields:

| Field         | Value                                                                                                                                                                  |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`       | Optional. The name a person sees. Defaults to the role.                                                                                                                |
| `description` | Optional. What else the role sets. **Appearance > Look** shows it under the label.                                                                                     |
| `fallback`    | The `font-family` list the role uses when the site sets no font, such as `'Iowan Old Style', Georgia, serif`. Each family is plain or quoted.                          |
| `style`       | Optional. The style the stylesheet draws the role in. See [Styles, spacing and strength](#styles-spacing-and-strength).                                                |
| `spacing`     | Optional, for `heading`. The letter spacing the stylesheet draws headings with: `tight` or `normal`. See [Styles, spacing and strength](#styles-spacing-and-strength). |
| `strength`    | Optional, for `body`. How heavily the stylesheet has macOS draw text: `lighter` or `stronger`. See [Styles, spacing and strength](#styles-spacing-and-strength).       |
| `families`    | Optional. The families the theme ships for the role. See [Families a theme ships](#families-a-theme-ships).                                                            |

The role is lower-case letters, digits and hyphens, starting with a letter.
The stylesheet reads each role from the custom property `--font-<role>`. A
page that sets a font for a role sets that property to the family followed by
the fallback, for example `--font-heading: "Fraunces", Georgia, serif`.

The CMS drops a role whose name is not usable, that has no `fallback`, or whose
fallback holds anything other than family names separated by commas: no `;`,
braces, angle brackets or backslashes, and no quote left open. It keeps the
rest, in the order the manifest lists them.

The stylesheet must give `--font-<role>` its fallback on `:root` and read
every role it declares. See [Fonts](page-shell.md#fonts).

A theme with no `fonts` loads as before. Font roles follow the same rule as
schemes: a site theme with no `fonts` that ships no `static/style.css` of its
own offers the packaged theme's roles, and one that ships its own stylesheet
offers none.

### Styles, spacing and strength

`style` is `regular`, `italic`, `bold` or `bold-italic`. It says two things: the style the stylesheet draws the role in
by default, and that the stylesheet can draw the others. **Appearance > Look**
then offers a style for the role. The CMS has that setting for `heading` and
`label`. A page drawn in another style than the
role's `style` prints it on `<html>` as `data-style-<role>`, for example
`data-style-heading="italic"`. A role with no `style` offers none.

`spacing` on `heading` works the same way for letter spacing. A page drawn in the
other spacing prints it as `data-spacing-heading`, for example
`data-spacing-heading="normal"`, and the stylesheet needs a rule for it.

`strength` on `body` is the theme's default text strength, and makes the same
screen offer one. The page draws the other strength itself, so the stylesheet
needs no rule for it.

### Families a theme ships

`families` maps a family name to the path of its `@font-face` stylesheet under
the theme's `static/` directory:

```json
"fonts": {
  "body": {
    "label": "Body text",
    "fallback": "Georgia, serif",
    "strength": "lighter",
    "families": { "ET Book": "et-book/et-book.css" }
  }
}
```

**Appearance > Look** lists these families before the Google ones. A page that
uses one links the stylesheet from the theme, and the server never asks Google
Fonts for it. The name is letters and digits in words separated by single
spaces, and the path ends in `.css`, with letters, digits, hyphens, underscores
and slashes before that. The CMS drops an entry that breaks either rule.

The packaged theme declares `heading` (Headings), `body` (Body text) and
`label` (Menus and labels). All three ship ET Book. Headings and body text fall
back to the serif stack
`'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif`,
and labels to the sans stack
`system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`.

The CMS has settings for these three roles. It ignores any other role.
