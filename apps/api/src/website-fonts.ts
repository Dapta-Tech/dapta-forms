/**
 * The typeface dForms offers that looks most like one it does not, for the
 * website branding reader: a form cannot load a brand's licensed typeface, so
 * the reader names it and says which one comes closest.
 */
import type { FormFont } from '@quill/engine';

/** Typefaces people's websites use, by the dForms one that stands in for them. */
const LOOKS_LIKE: ReadonlyArray<[FormFont, RegExp]> = [
  ['space-grotesk', /\b(?:space mono|sora|syne|orbitron|exo|chakra petch|rajdhani|jetbrains mono|eurostile|michroma|audiowide|krona one|unbounded|clash display)\b|\bmono\b/i],
  ['playfair', /\b(?:didot|bodoni|abril fat ?face|cormorant|dm serif|instrument serif|cinzel|prata|gilda|marcellus|bodoni moda|yeseva|gloock|italiana)\b/i],
  ['fraunces', /\b(?:georgia|times|garamond|baskerville|merriweather|lora|recoleta|cooper|caslon|crimson|libre baskerville|pt serif|source serif|noto serif|roboto slab|bitter|arvo|rokkitt|zilla slab|cardo|alegreya|spectral|vollkorn|minion|palatino|cambria)\b/i],
  ['manrope', /\b(?:plus jakarta sans|mulish|muli|nunito sans|red hat (?:display|text)|onest|gantari|wix madefor)\b/i],
  ['dm-sans', /\b(?:google sans|product sans|albert sans|be vietnam|instrument sans|geist|satoshi|general sans|hanken grotesk|bricolage grotesque|circular|afacad|afacadflux)\b/i],
  ['poppins', /\b(?:montserrat|gotham|visby|futura|avenir|century gothic|raleway|nunito|quicksand|outfit|jost|urbanist|sofia|gilroy|lexend|league spartan|prompt|josefin sans|comfortaa|varela|cera|axiforma|museo|fredoka|baloo|proxima nova|red rose|questrial|spartan|codec|campton|geometria|biko)\b/i],
  ['work-sans', /\b(?:franklin gothic|libre franklin|archivo|oswald|barlow|bebas|anton|league gothic|din|titillium|fjalla|teko|roboto condensed|knockout|trade gothic|akzidenz)\b/i],
  ['figtree', /\b(?:hind|cabin|lato|karla|rubik|catamaran|mukta|calibri|carlito|gill sans|frutiger|myriad|cronos|verdana|trebuchet)\b/i],
  ['inter', /\b(?:roboto|helvetica|arial|open sans|sf pro|san francisco|segoe ui|noto sans|source sans|ibm plex sans|public sans|assistant|heebo|tahoma|ubuntu|fira sans|neue haas|univers|suisse|aktiv)\b/i],
];

/** The dForms typeface closest to this one. Always an answer: an unknown sans serif reads most like Inter. */
export function closestFont(name: string): FormFont {
  for (const [font, like] of LOOKS_LIKE) if (like.test(name)) return font;
  if (/\bserif\b|slab|roman|antiqua/i.test(name) && !/sans/i.test(name)) return 'fraunces';
  return 'inter';
}
