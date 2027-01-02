/** What of the settings and the configuration a card's layout is made from (looks.ts, layout-rules.ts, present.ts, tag-look.ts). */
const READ = /^[tT]ag(?!s|Style|Cache|Offered)|TagsPosition$|^[rR]atingTagsOn|^[lL]ogoTagsMaxLogos$|^(?:Quality|Awards)TagImages$|^AwardsTagImage(?:Sizes|Arrangement)$/;

/**
 * Whether a change of this setting lays the cards out anew. The switches of the tag types do not: a type's tags come and
 * go by themselves (groups.ts standsAsItIs).
 * @param name - As in JE.currentSettings or JE.pluginConfig.
 */
export const decidesLayout = (name: string): boolean => READ.test(name);
