//! Verified prefix and bounded remaining plan, one approval per step, no automatic retries.
use crate::{notes::Snapshot, plan, Step};
use serde::Serialize;
use std::time::{Duration, Instant};

pub const TTL: Duration = Duration::from_secs(120);

#[derive(Debug, Serialize)]
pub struct Review {
    pub id: u32,
    pub index: usize,
    pub total: usize,
    pub step: Step,
    pub remaining_ms: u64,
    pub remaining: Vec<Step>,
    pub changes_left: u8,
}

#[derive(Debug, PartialEq)]
enum Phase {
    Review,
    Paused,
    Pending(Instant),
    Stopped,
    Complete,
}

pub struct Session {
    id: u32,
    steps: Vec<Step>,
    index: usize,
    expires: Instant,
    phase: Phase,
    state: Snapshot,
    changes_left: u8,
    blocked: bool,
}

impl Session {
    pub fn new(id: u32, input: &str, now: Instant) -> Result<Self, String> {
        Ok(Self {
            id,
            steps: plan(input)?,
            index: 0,
            expires: now + TTL,
            phase: Phase::Review,
            state: Snapshot::default(),
            changes_left: 2,
            blocked: false,
        })
    }
    pub fn id(&self) -> u32 {
        self.id
    }
    pub fn stop(&mut self) {
        self.state = Snapshot::default();
        self.phase = Phase::Stopped;
        self.steps.clear();
    }
    fn check(&mut self, id: u32, index: usize, focused: bool, now: Instant) -> Result<(), String> {
        if self.id != id {
            return Err("旧会话已失效".into());
        }
        if !focused || now >= self.expires || self.index != index || self.index >= self.steps.len()
        {
            self.stop();
            return Err("窗口失焦、计划超时或步骤已失效".into());
        }
        Ok(())
    }
    pub fn review(&self, now: Instant) -> Result<Review, String> {
        if self.phase != Phase::Review || now >= self.expires {
            return Err("当前没有待审批动作".into());
        }
        Ok(Review {
            id: self.id,
            index: self.index,
            total: self.steps.len(),
            step: self.steps[self.index].clone(),
            remaining: self.steps[self.index..].to_vec(),
            changes_left: self.changes_left,
            remaining_ms: (self.expires - now).as_millis() as u64,
        })
    }
    pub fn set_paused(
        &mut self,
        id: u32,
        index: usize,
        focused: bool,
        actual: Snapshot,
        paused: bool,
        now: Instant,
    ) -> Result<Option<Review>, String> {
        self.check(id, index, focused, now)?;
        if paused
            && matches!(self.phase, Phase::Pending(_))
            && self.steps[index].kind == "scroll"
            && self.state == actual
            && self.changes_left > 0
        {
            self.blocked = true;
            self.phase = Phase::Paused;
            return Ok(None);
        }
        if self.blocked
            || self.state != actual
            || !matches!(
                (&self.phase, paused),
                (Phase::Review, true) | (Phase::Paused, false)
            )
        {
            self.stop();
            return Err("现场或任务状态已变化，已停止。".into());
        }
        if paused {
            self.phase = Phase::Paused;
            Ok(None)
        } else {
            self.phase = Phase::Review;
            self.review(now).map(Some)
        }
    }
    pub fn revise(
        &mut self,
        id: u32,
        index: usize,
        focused: bool,
        actual: Snapshot,
        input: &str,
        now: Instant,
    ) -> Result<Review, String> {
        self.check(id, index, focused, now)?;
        if self.phase != Phase::Paused || self.state != actual {
            self.stop();
            return Err("任务或现场已变化，已停止".into());
        }
        if self.changes_left == 0 {
            return Err("本次任务调整次数已用完".into());
        }
        let tail = plan(input)?;
        if tail.is_empty() || index + tail.len() > crate::MAX_STEPS {
            return Err("已复核与新步骤合计须在 8 步内".into());
        }
        if self.blocked && tail[0] == self.steps[index] {
            return Err("滚动已到边界，请更换第一步".into());
        }
        if self.steps[index..] == tail {
            return Err("步骤没有变化，可直接恢复".into());
        }
        crate::notes::forecast_from(self.state.clone(), &tail)?;
        self.steps.truncate(index);
        self.steps.extend(tail);
        self.blocked = false;
        self.changes_left -= 1;
        self.phase = Phase::Review;
        self.review(now)
    }

    pub fn approve(
        &mut self,
        id: u32,
        index: usize,
        focused: bool,
        now: Instant,
    ) -> Result<Step, String> {
        self.check(id, index, focused, now)?;
        if self.phase != Phase::Review {
            self.stop();
            return Err("重复审批，已停止".into());
        }
        let step = self.steps[index].clone();
        let wait = if step.kind == "wait" {
            step.duration_ms
        } else {
            0
        };
        self.phase = Phase::Pending(now + Duration::from_millis(wait.into()));
        Ok(step)
    }
    pub fn verify_result(
        &mut self,
        id: u32,
        index: usize,
        focused: bool,
        actual: Snapshot,
        now: Instant,
    ) -> Result<Option<Review>, String> {
        self.check(id, index, focused, now)?;
        if !self.state.verify(&self.steps[index], &actual) {
            self.stop();
            return Err("复核不符或未产生预期效果，已停止，不会重试".into());
        }
        let next = self.confirm(id, index, focused, true, now)?;
        self.state = if next.is_some() {
            actual
        } else {
            Snapshot::default()
        };
        Ok(next)
    }
    fn confirm(
        &mut self,
        id: u32,
        index: usize,
        focused: bool,
        changed: bool,
        now: Instant,
    ) -> Result<Option<Review>, String> {
        self.check(id, index, focused, now)?;
        if !changed || !matches!(self.phase,Phase::Pending(due) if now>=due) {
            self.stop();
            return Err("未确认动作结果，已停止，不会重试".into());
        }
        self.index += 1;
        if self.index == self.steps.len() {
            self.phase = Phase::Complete;
            self.steps.clear();
            return Ok(None);
        }
        self.phase = Phase::Review;
        self.review(now).map(Some)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn ready(t: Instant) -> Session {
        Session::new(7, "点击 500 320；输入 羽令", t).unwrap()
    }
    #[test]
    fn resume_keeps_progress_and_deadline() {
        let t = Instant::now();
        let mut s = Session::new(7, "等待 100；输入 你好", t).unwrap();
        s.approve(7, 0, true, t).unwrap();
        let now = t + Duration::from_secs(1);
        s.verify_result(7, 0, true, Snapshot::default(), now)
            .unwrap();
        assert!(s
            .set_paused(7, 1, true, Snapshot::default(), true, now)
            .unwrap()
            .is_none());
        assert!(s.review(now).is_err());
        let review = s
            .set_paused(7, 1, true, Snapshot::default(), false, now)
            .unwrap()
            .unwrap();
        assert_eq!((review.index, review.remaining_ms), (1, 119000));
        assert_eq!(s.approve(7, 1, true, now).unwrap().detail, "你好");
    }
    #[test]
    fn paused_cannot_approve_or_extend_deadline() {
        let t = Instant::now();
        for expire in [true, false] {
            let mut s = ready(t);
            s.set_paused(7, 0, true, Snapshot::default(), true, t)
                .unwrap();
            if expire {
                assert!(s
                    .set_paused(7, 0, true, Snapshot::default(), false, t + TTL)
                    .is_err())
            } else {
                assert!(s.approve(7, 0, true, t).is_err())
            }
            assert!(s.review(t).is_err());
        }
    }
    #[test]
    fn bounded_revision_preserves_confirmed_steps() {
        let t = Instant::now();
        let mut s = Session::new(7, "等待 100；输入 旧", t).unwrap();
        s.approve(7, 0, true, t).unwrap();
        let now = t + Duration::from_secs(1);
        s.verify_result(7, 0, true, Snapshot::default(), now)
            .unwrap();
        for n in 0..2 {
            s.set_paused(7, 1, true, Snapshot::default(), true, now)
                .unwrap();
            assert!(s
                .revise(7, 1, true, Snapshot::default(), "按键 Enter", now)
                .is_err());
            let r = s
                .revise(
                    7,
                    1,
                    true,
                    Snapshot::default(),
                    &format!("输入 新{n}；按键 Enter"),
                    now,
                )
                .unwrap();
            assert_eq!(
                (r.index, r.total, r.changes_left, r.remaining_ms),
                (1, 3, 1 - n, 119000)
            );
        }
        s.set_paused(7, 1, true, Snapshot::default(), true, now)
            .unwrap();
        assert!(s
            .revise(7, 1, true, Snapshot::default(), "输入 第三次", now)
            .is_err());
        assert_eq!(
            s.set_paused(7, 1, true, Snapshot::default(), false, now)
                .unwrap()
                .unwrap()
                .step
                .detail,
            "新1"
        );
    }
    #[test]
    fn revision_cannot_bypass_pause() {
        let t = Instant::now();
        let mut s = ready(t);
        assert!(s
            .revise(7, 0, true, Snapshot::default(), "输入 x", t)
            .is_err());
        assert!(s.review(t).is_err());
    }
    #[test]
    fn blocked_scroll_requires_replacement() {
        let t = Instant::now();
        let mut s = Session::new(1, "向下滚动；等待 100", t).unwrap();
        s.approve(1, 0, true, t).unwrap();
        s.set_paused(1, 0, true, Snapshot::default(), true, t)
            .unwrap();
        assert!(s
            .revise(1, 0, true, Snapshot::default(), "向下滚动", t)
            .is_err());
        let r = s
            .revise(1, 0, true, Snapshot::default(), "等待 100", t)
            .unwrap();
        assert_eq!(r.step.kind, "wait");
    }
    #[test]
    fn successful_sequence() {
        let t = Instant::now();
        let mut s = ready(t);
        assert_eq!(s.review(t).unwrap().total, 2);
        assert_eq!(s.approve(7, 0, true, t).unwrap().kind, "click");
        assert_eq!(s.confirm(7, 0, true, true, t).unwrap().unwrap().index, 1);
        assert_eq!(s.approve(7, 1, true, t).unwrap().detail, "羽令");
        assert!(s.confirm(7, 1, true, true, t).unwrap().is_none());
        assert!(s.approve(7, 1, true, t).is_err());
    }
    #[test]
    fn duplicate_or_out_of_order() {
        let t = Instant::now();
        let mut s = ready(t);
        assert!(s.approve(7, 1, true, t).is_err());
        let mut s = ready(t);
        s.approve(7, 0, true, t).unwrap();
        assert!(s.approve(7, 0, true, t).is_err());
        assert!(s.confirm(7, 0, true, true, t).is_err());
        assert!(ready(t).confirm(7, 0, true, true, t).is_err());
    }
    #[test]
    fn stale_does_not_touch_new() {
        let t = Instant::now();
        let mut s = ready(t);
        assert!(s.approve(6, 0, true, t).is_err());
        assert!(s.approve(7, 0, true, t).is_ok());
    }
    #[test]
    fn expiry_and_focus() {
        let t = Instant::now();
        assert!(ready(t).approve(7, 0, true, t + TTL).is_err());
        assert!(ready(t).approve(7, 0, false, t).is_err());
        for (focus, when) in [(false, t), (true, t + TTL)] {
            let mut s = ready(t);
            s.approve(7, 0, true, t).unwrap();
            assert!(s.confirm(7, 0, focus, true, when).is_err());
            assert!(s.approve(7, 1, true, when).is_err());
        }
    }
    #[test]
    fn negative_feedback_never_retries() {
        let t = Instant::now();
        let mut s = ready(t);
        s.approve(7, 0, true, t).unwrap();
        assert!(s.confirm(7, 0, true, false, t).is_err());
        assert!(s.approve(7, 0, true, t).is_err());
    }
    #[test]
    fn wait_and_cancel() {
        let t = Instant::now();
        for (ms, stop, ok) in [(299, false, false), (300, false, true), (310, true, false)] {
            let mut s = Session::new(7, "等待 300；输入 hi", t).unwrap();
            s.approve(7, 0, true, t).unwrap();
            if stop {
                s.stop()
            }
            assert_eq!(
                s.confirm(7, 0, true, true, t + Duration::from_millis(ms))
                    .is_ok(),
                ok
            );
        }
    }
    #[test]
    fn invalid_batch_and_rejection() {
        let t = Instant::now();
        assert!(Session::new(8, "点击 0 0；移动 -1 5", t).is_err());
        let mut s = ready(t);
        s.stop();
        assert!(s.approve(7, 0, true, t).is_err());
    }
}
