package main

import (
	"regexp"
	"strings"
	"unicode"
)

// Words that a name may not have. Those in blockedAnywhere are found inside
// other words too; the rest only as a whole word, as they are part of harmless
// ones: "Cassandra", "Scunthorpe", "Matsushita".
var (
	blockedAnywhere = blocklist(false, "fuck", "bitch", "faggot", "asshole", "arsehole", "cocksuck", "dickhead", "jizz", "dildo", "whore", "bullshit")
	blockedWord     = blocklist(true, "shit", "shits", "shitty", "shithead", "ass", "asses", "arse", "bastard", "cunt", "cunts", "cock", "cocks",
		"cum", "pussy", "slut", "sluts", "tits", "titties", "twat", "wank", "wanker", "wankers", "porn", "porno", "penis", "vagina", "anal", "anus",
		"rape", "raper", "rapist", "pedo", "paedo", "pedophile", "paedophile", "nigger", "niggers", "nigga", "niggas", "fag", "fags", "kike", "kikes",
		"spic", "spics", "chink", "chinks", "gook", "gooks", "wetback", "tranny", "trannies", "retard", "retards", "retarded", "nazi", "nazis", "hitler", "kkk")
	lookalikes = strings.NewReplacer("0", "o", "1", "i", "!", "i", "3", "e", "4", "a", "@", "a", "5", "s", "$", "s", "7", "t")
)

// blocklist matches any of the words, also with letters repeated.
func blocklist(whole bool, words ...string) *regexp.Regexp {
	for i, word := range words {
		words[i] = strings.Join(strings.Split(word, ""), "+") + "+"
	}
	pattern := strings.Join(words, "|")
	if whole {
		pattern = "^(?:" + pattern + ")$"
	}
	return regexp.MustCompile(pattern)
}

// offensive tells whether a name has a blocked word, digits and signs read as
// the letters they look like and letters set apart read as one word. It is a
// basic check: other spellings pass.
func offensive(name string) bool {
	words := strings.FieldsFunc(lookalikes.Replace(strings.ToLower(name)), func(r rune) bool { return !unicode.IsLetter(r) })
	spelled := ""
	for _, word := range words {
		if len(word) == 1 {
			spelled += word
			continue
		}
		if blocked(spelled) || blocked(word) {
			return true
		}
		spelled = ""
	}
	return blocked(spelled)
}

func blocked(word string) bool {
	return blockedAnywhere.MatchString(word) || blockedWord.MatchString(word)
}
