package luatable

import (
	"reflect"
	"strings"
	"testing"
)

const madeUp = `dofile_once("data/scripts/lib/x.lua")
SOME_FLAG = true -- a comment with { braces

things =
{
	--[[{
		id = "COMMENTED_OUT",
	},]]--
	{
		id          = "FIRST",
		name 		= "$thing_first",
		kind 		= KIND_ONE,
		price = 100,
		related = {"a.xml", "b.xml"},
		action 		= function()
			if ( x > 1 ) then
				local t = { "}", 'end' }
				for i = 1, 3 do y = y + 1 end
			elseif z then
				while false do end
			end
			repeat n = n - 1 until n < 0
		end,
	};
	{
		id = 'SECOND', name = [[$thing_second]], desc = "say \"hi\"\n\x41\z
		   B",
		nested = { deep = { id = "NOT_A_RECORD" } },
		kind = KIND_TWO
	},
}

function helper( things ) return things[1] end
`

func TestRecordsReadsStringAndNameFieldsOfEachElement(t *testing.T) {
	got, err := Records([]byte(madeUp), "things")
	if err != nil {
		t.Fatal(err)
	}
	want := []Record{
		{Strings: map[string]string{"id": "FIRST", "name": "$thing_first"}, Names: map[string]string{"kind": "KIND_ONE"}},
		{Strings: map[string]string{"id": "SECOND", "name": "$thing_second", "desc": "say \"hi\"\nAB"}, Names: map[string]string{"kind": "KIND_TWO"}},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %+v\nwant %+v", got, want)
	}
}

func TestAFieldGivenTwiceTakesItsLastValue(t *testing.T) {
	got, err := Records([]byte(`things = { { id = "A", kind = K_ONE, id = "Z", kind = "two" } }`), "things")
	if err != nil {
		t.Fatal(err)
	}
	if r := got[0]; r.Strings["id"] != "Z" || r.Strings["kind"] != "two" || r.Names["kind"] != "" {
		t.Errorf("got %+v", r)
	}
}

func TestNumbersReadsTopLevelAssignments(t *testing.T) {
	got, err := Numbers([]byte("-- note\nA_ONE\t= 0\nA_TWO = 7 -- trailing\nlocal B = 3\nC = \"x\"\n"))
	if err != nil {
		t.Fatal(err)
	}
	if want := map[string]float64{"A_ONE": 0, "A_TWO": 7}; !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	got, err = Numbers([]byte("A = 3 and 4\nB, C = 1\nD = 2 + 1\nE = 5 local x = 1\nF = 0x10\nG = 1\nG = G + 5"))
	if err != nil {
		t.Fatal(err)
	}
	if want := map[string]float64{"E": 5, "F": 16}; !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestSourcesThatDoNotFitAreRefused(t *testing.T) {
	for name, src := range map[string]string{
		"no such table":         "other = { { id = \"A\" } }",
		"assigned twice":        "things = { { id = \"A\" } }\nthings = {}",
		"not a table":           "things = make_things()",
		"element not a table":   "things = { { id = \"A\" }, \"B\" }",
		"unclosed table":        "things = { { id = \"A\" }",
		"unclosed string":       "things = { { id = \"A }",
		"unclosed comment":      "things = { --[[ { id = \"A\" } }",
		"unclosed function":     "things = { { id = \"A\", f = function() if x then end } }",
		"stray end":             "things = { { id = \"A\", f = end } }",
		"assigned in a list":    "x, things = 1, { { id = \"A\" } }",
		"a local":               "local things = { { id = \"A\" } }",
		"added to later":        "things = { { id = \"A\" } }\nthings[#things+1] = { id = \"B\" }",
		"inserted into later":   "things = { { id = \"A\" } }\ntable.insert(things, { id = \"B\" })",
		"a bracketed key":       "things = { { id = \"A\", [\"id\"] = \"Z\" } }",
		"a key named by a name": "K = \"id\"\nthings = { { id = \"A\", [K] = \"Z\" } }",
		"through _G":            "things = { { id = \"A\" } }\n_G.things[2] = { id = \"B\" }",
		"an unknown escape":     "things = { { id = \"\\u{48}\" } }",
	} {
		if got, err := Records([]byte(src), "things"); err == nil {
			t.Errorf("%s: no error, got %+v", name, got)
		}
	}
}

func TestNestingIsBounded(t *testing.T) {
	nested := func(depth int) string {
		return "things = { { id = \"A\", x = " + strings.Repeat("{", depth-2) + strings.Repeat("}", depth-2) + " } }"
	}
	if _, err := Records([]byte(nested(maxDepth)), "things"); err != nil {
		t.Fatalf("nested %d deep: %v", maxDepth, err)
	}
	if _, err := Records([]byte(nested(maxDepth+1)), "things"); err == nil {
		t.Fatalf("nested %d deep: no error", maxDepth+1)
	}
}

func FuzzRecords(f *testing.F) {
	f.Add([]byte(madeUp))
	f.Fuzz(func(t *testing.T, src []byte) {
		Records(src, "things")
		Numbers(src)
	})
}
