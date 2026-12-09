import { describe, expect, it } from "vitest";
import {
  claudeCommand,
  cloneCommand,
  cloneName,
  clonePath,
  commitCommand,
  discardCommands,
  fixChecksCommand,
  fixIssueCommand,
  isClaudeWorktree,
  openFileCommand,
  openUrlCommand,
  quote,
  reviewCommand,
  shellKind,
  tagCommand,
  validRefName,
  withClaudeHooks,
} from "./shell";

describe("quote", () => {
  it("doubles an apostrophe for PowerShell and closes around it for POSIX", () => {
    expect(quote("don't", "powershell")).toBe("'don''t'");
    expect(quote("don't", "posix")).toBe("'don'\\''t'");
  });

  it("keeps a space inside one argument", () => {
    expect(quote("My Folder/file.ts", "powershell")).toBe("'My Folder/file.ts'");
    expect(quote("My Folder/file.ts", "posix")).toBe("'My Folder/file.ts'");
  });

  it("gives an empty string two quotes rather than nothing", () => {
    expect(quote("", "posix")).toBe("''");
  });

  it("gives PowerShell '\"\"' for an empty string, since '' is a zero-length argument PowerShell drops before gh sees it", () => {
    expect(quote("", "powershell")).toBe('\'""\'');
  });

  it("doubles the typographic single quotes PowerShell reads as quotes, so none can end the string", () => {
    // U+2018 to U+201B each close a PowerShell single-quoted string. An issue
    // title is somebody else's text, and `claude '...'` is typed with it inside.
    for (const mark of ["‘", "’", "‚", "‛"]) {
      expect(quote(`x${mark}; calc; ${mark}y`, "powershell")).toBe(
        `'x${mark}${mark}; calc; ${mark}${mark}y'`,
      );
    }
    expect(quote("It’s", "powershell")).toBe("'It’’s'");
    // POSIX shells read only the ASCII one.
    expect(quote("It’s", "posix")).toBe("'It’s'");
  });

  // The expected lines match a rule run through Windows PowerShell 5.1: each
  // reaches the program as the one argument named, give or take an added space.
  it.each([
    ['Revert "Add a thing": more', `'Revert \\"Add a thing\\": more'`],
    ['say \\"hi\\"', `'say \\\\\\"hi\\\\\\"'`],
    ['a"b', `'a\\"b'`],
    ["C:\\Some Folder\\", `'C:\\Some Folder\\\\'`],
    ["trailing\\", `'trailing\\'`],
    ['"two words"', `'\\"two words\\" '`],
    ['"a b', `' \\"a b'`],
  ])("escapes %s for Windows PowerShell, which does not", (value, typed) => {
    expect(quote(value, "powershell")).toBe(typed);
  });

  it("leaves a double quote alone for PowerShell 7 and POSIX", () => {
    expect(quote('say "hi"', "pwsh")).toBe(`'say "hi"'`);
    expect(quote('say "hi"', "posix")).toBe(`'say "hi"'`);
  });

  it("hands a cmdlet the text untouched", () => {
    expect(openFileCommand('a "b"', "powershell")).toBe(`Invoke-Item 'a "b"'`);
    expect(openUrlCommand('https://h/?q="x y"', "powershell")).toBe(`Start-Process 'https://h/?q="x y"'`);
  });

  it("expands nothing: a dollar and a backtick come through as typed", () => {
    expect(quote("$env:TEMP `x", "powershell")).toBe("'$env:TEMP `x'");
    expect(quote("$HOME", "posix")).toBe("'$HOME'");
  });
});

describe("shellKind", () => {
  it("reads the shell from the last path component", () => {
    expect(shellKind("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe")).toBe("powershell");
    expect(shellKind("C:\\Program Files\\PowerShell\\7\\pwsh.exe")).toBe("pwsh");
    expect(shellKind("/bin/bash")).toBe("posix");
    expect(shellKind(undefined)).toBe("powershell");
  });
});

describe("commitCommand", () => {
  it("types a subject alone with -m", () => {
    expect(commitCommand("Fix the thing", null, "powershell")).toBe("git commit -m 'Fix the thing'");
  });

  it("carries a described commit by file, so a list in the body keeps its lines", () => {
    // The subject is not on the line: the file holds the whole message.
    expect(commitCommand("Fix the thing", "C:\\data\\scratch\\msg.txt", "powershell")).toBe(
      "git commit -F 'C:\\data\\scratch\\msg.txt'",
    );
  });

  it("trims the subject and puts --amend before the message", () => {
    expect(commitCommand("  Reword  ", null, "posix", true)).toBe("git commit --amend -m 'Reword'");
  });
});

describe("discardCommands", () => {
  const tracked = { path: "src/a.ts", untracked: false };
  const untracked = { path: "notes.md", untracked: true };

  it("restores a tracked file", () => {
    expect(discardCommands([tracked], "powershell")).toEqual(["git restore -- 'src/a.ts'"]);
  });

  it("cleans an untracked file, which restore has nothing to restore", () => {
    expect(discardCommands([untracked], "powershell")).toEqual(["git clean -f -- 'notes.md'"]);
  });

  it("names both commands when both kinds are selected", () => {
    expect(discardCommands([tracked, untracked], "powershell")).toEqual([
      "git restore -- 'src/a.ts'",
      "git clean -f -- 'notes.md'",
    ]);
  });

  it("says . for the whole tree, and -d for the directories that are new", () => {
    expect(discardCommands([tracked, untracked], "powershell", true)).toEqual([
      "git restore -- .",
      "git clean -fd",
    ]);
    expect(discardCommands([tracked], "powershell", true)).toEqual(["git restore -- ."]);
  });
});

describe("tagCommand", () => {
  it("is lightweight without a message and annotated with one", () => {
    expect(tagCommand("v1.0.0", "", "abc1234", "powershell")).toBe("git tag 'v1.0.0' abc1234");
    expect(tagCommand("v1.0.0", "First release", "abc1234", "powershell")).toBe(
      "git tag -a -m 'First release' 'v1.0.0' abc1234",
    );
  });

  it("gives each paragraph its own -m", () => {
    expect(tagCommand("v1.0.0", "First\nrelease\n\nWith notes", "abc1234", "posix")).toBe(
      "git tag -a -m 'First release' -m 'With notes' 'v1.0.0' abc1234",
    );
  });
});

describe("fixIssueCommand", () => {
  it("names the issue and points at gh issue view for the body, quoted as one argument", () => {
    expect(fixIssueCommand(42, "Crash on launch", "powershell")).toBe(
      "claude 'Fix issue #42: Crash on launch. Read it with gh issue view 42 for the full description and comments.'",
    );
  });

  it("escapes a double quote, which would split the prompt in Windows PowerShell", () => {
    expect(fixIssueCommand(8, 'Revert "Add a thing"', "powershell")).toContain(
      'Fix issue #8: Revert \\"Add a thing\\".',
    );
  });

  it("quotes a title with an apostrophe for the shell it is typed into", () => {
    expect(fixIssueCommand(7, "Doesn't build", "posix")).toBe(
      "claude 'Fix issue #7: Doesn'\\''t build. Read it with gh issue view 7 for the full description and comments.'",
    );
  });
});

describe("fixChecksCommand", () => {
  const run = (state: "SUCCESS" | "FAILURE", runId: number | null) => ({
    name: "ci",
    state,
    url: null,
    runId,
  });
  const pr = { number: 12, title: "Speed up CI", headRef: "ci/cache", checkRuns: [] };

  it("names the branch and one log command per failed run", () => {
    const checkRuns = [run("FAILURE", 100), run("FAILURE", 100), run("SUCCESS", 200), run("FAILURE", 300)];
    expect(fixChecksCommand({ ...pr, checkRuns }, "powershell")).toBe(
      "claude 'Fix the failing checks on pull request #12: Speed up CI. Its branch is ci/cache. " +
        "Run gh pr checks 12 to see what failed, and gh run view 100 --log-failed and gh run view 300 --log-failed for the logs.'",
    );
  });

  it("stops at gh pr checks when the failure has no Actions run", () => {
    expect(fixChecksCommand({ ...pr, headRef: null, checkRuns: [run("FAILURE", null)] }, "posix")).toBe(
      "claude 'Fix the failing checks on pull request #12: Speed up CI. Run gh pr checks 12 to see what failed.'",
    );
  });

  it("sends a revert's quoted title through PowerShell in one piece", () => {
    expect(fixChecksCommand({ ...pr, title: 'Revert "Speed up CI"' }, "powershell")).toContain(
      'Revert \\"Speed up CI\\".',
    );
  });
});

describe("validRefName", () => {
  // The examples under `git check-ref-format`'s rules, one per rule.
  it.each([
    ["v1.0.0", true],
    ["feature/thing", true],
    ["release-2026.09", true],
    ["", false],
    ["@", false],
    ["-flag", false],
    ["/leading", false],
    ["trailing/", false],
    ["ends.", false],
    ["ends.lock", false],
    ["a..b", false],
    ["a@{b", false],
    ["a//b", false],
    ["has space", false],
    ["tilde~", false],
    ["caret^", false],
    ["colon:", false],
    ["question?", false],
    ["star*", false],
    ["bracket[", false],
    ["back\\slash", false],
    ["control\x07", false],
    ["del\x7f", false],
    [".hidden", false],
    ["a/.hidden", false],
    ["a/b.lock/c", false],
  ])("%j is %s", (name, ok) => {
    expect(validRefName(name)).toBe(ok);
  });
});

describe("clone", () => {
  it("names the folder the way git does", () => {
    expect(cloneName("https://github.com/JacobPoteet/GitView.git")).toBe("GitView");
    expect(cloneName("https://github.com/JacobPoteet/GitView/")).toBe("GitView");
    expect(cloneName("git@github.com:JacobPoteet/GitView.git")).toBe("GitView");
    expect(cloneName("git@host:solo")).toBe("solo");
    expect(cloneName("C:\\origins\\atlas.git")).toBe("atlas");
  });

  it("refuses a URL with no usable name", () => {
    expect(cloneName("")).toBeNull();
    expect(cloneName("https://")).toBeNull();
    expect(cloneName("not a url")).toBeNull();
  });

  it("joins with the parent's own separator", () => {
    expect(clonePath("F:\\GitHub", "x")).toBe("F:\\GitHub\\x");
    expect(clonePath("F:\\GitHub\\", "x")).toBe("F:\\GitHub\\x");
    expect(clonePath("/home/me/src", "x")).toBe("/home/me/src/x");
  });

  it("quotes both arguments", () => {
    expect(cloneCommand(" https://h/o/r.git ", "C:\\My Code\\r", "powershell")).toBe(
      "git clone 'https://h/o/r.git' 'C:\\My Code\\r'",
    );
  });
});

describe("isClaudeWorktree", () => {
  it("knows a Claude Code worktree by its folder", () => {
    expect(isClaudeWorktree("F:\\GitHub\\app\\.claude\\worktrees\\issue 9")).toBe(true);
    expect(isClaudeWorktree("F:/GitHub/app/.claude/worktrees/x")).toBe(true);
    expect(isClaudeWorktree("F:\\GitHub\\app.worktrees\\x")).toBe(false);
  });
});

describe("claudeCommand", () => {
  it("is bare claude without hooks and names the file with them", () => {
    expect(claudeCommand(null, "powershell")).toBe("claude");
    expect(claudeCommand("C:/d/h.json", "powershell")).toBe("claude --settings 'C:/d/h.json'");
  });
});

describe("withClaudeHooks", () => {
  it("puts the settings file after claude and keeps the prompt", () => {
    expect(withClaudeHooks("claude 'Fix issue #4: Crash.'", "C:/d/h.json", "powershell")).toBe(
      "claude --settings 'C:/d/h.json' 'Fix issue #4: Crash.'",
    );
  });

  it("leaves the line alone without a file or without claude", () => {
    expect(withClaudeHooks("claude 'Fix it.'", null, "powershell")).toBe("claude 'Fix it.'");
    expect(withClaudeHooks("gh pr merge 3 --squash", "C:/d/h.json", "powershell")).toBe(
      "gh pr merge 3 --squash",
    );
    expect(withClaudeHooks("claudette run", "C:/d/h.json", "powershell")).toBe("claudette run");
  });
});

describe("reviewCommand", () => {
  it("quotes the three-dot range as one argument", () => {
    expect(reviewCommand("origin/main", "feature", "powershell")).toBe(
      "git diff 'origin/main...feature'",
    );
  });

  it("names one file without the pager", () => {
    expect(reviewCommand("main", "it's", "posix", "src/a b.ts")).toBe(
      "git --no-pager diff 'main...it'\\''s' -- 'src/a b.ts'",
    );
  });
});
